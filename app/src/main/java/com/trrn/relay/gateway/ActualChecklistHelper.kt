package com.trrn.relay.gateway

import android.Manifest
import android.app.role.RoleManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.telecom.TelecomManager
import android.telephony.TelephonyManager
import androidx.core.content.ContextCompat
import java.io.File

data class SetupCheckItem(
    val id: String,
    val title: String,
    val ok: Boolean,
    val fixHint: String,
    val actionLabel: String?
)

object ActualChecklistHelper {
    fun runChecks(context: Context): List<SetupCheckItem> {
        val rootOk = hasRootAccess()
        val moduleOk = hasHelperPermissions(context)
        val simOk = hasActiveSim(context)
        val permsOk = hasRuntimePermissions(context)
        val bgOk = isBackgroundAlwaysAllowed(context)
        val dialerOk = isDefaultDialer(context)

        return listOf(
            SetupCheckItem(
                id = "root",
                title = "Root Access",
                ok = rootOk,
                fixHint = if (rootOk) "Root access is active." else "Open your root manager (Magisk) and allow Root access for Simple Call.",
                actionLabel = if (rootOk) null else "Request Root"
            ),
            SetupCheckItem(
                id = "module",
                title = "Call Audio Helper Module",
                ok = moduleOk,
                fixHint = if (moduleOk) {
                    "System call helper is active."
                } else if (rootOk) {
                    "Helper module missing or phone needs a reboot after installing."
                } else {
                    "Grant Root access first, then install the Helper module."
                },
                actionLabel = if (moduleOk) null else if (rootOk) "Install Helper" else "Recheck"
            ),
            SetupCheckItem(
                id = "dialer",
                title = "Silent Background Calls",
                ok = dialerOk,
                fixHint = if (dialerOk) {
                    "Calls run silently in the background without waking the screen or opening the dialer."
                } else {
                    "Set Simple Call as Default Phone so Actor calls stay hidden in the background."
                },
                actionLabel = if (dialerOk) null else "Set Silent Dialer"
            ),
            SetupCheckItem(
                id = "sim",
                title = "SIM Card & Mobile Signal",
                ok = simOk,
                fixHint = if (simOk) "SIM card is ready to place calls." else "Insert an active SIM card and make sure mobile signal is on.",
                actionLabel = if (simOk) null else "Recheck"
            ),
            SetupCheckItem(
                id = "permissions",
                title = "Phone, SMS & Mic Permissions",
                ok = permsOk,
                fixHint = if (permsOk) "All phone and microphone permissions granted." else "Tap Allow so the app can place calls and send audio.",
                actionLabel = if (permsOk) null else "Allow Permissions"
            ),
            SetupCheckItem(
                id = "background",
                title = "Always Run in Background",
                ok = bgOk,
                fixHint = if (bgOk) "Background battery limit is turned off." else "Disable battery saving so calls never drop when screen is off.",
                actionLabel = if (bgOk) null else "Fix Background"
            )
        )
    }

    fun hasRootAccess(): Boolean {
        return runCatching {
            val proc = ProcessBuilder("su", "-c", "id").redirectErrorStream(true).start()
            val out = proc.inputStream.bufferedReader().readText()
            val code = proc.waitFor()
            code == 0 && out.contains("uid=0")
        }.getOrDefault(false)
    }

    fun hasHelperPermissions(context: Context): Boolean {
        val cap = ContextCompat.checkSelfPermission(
            context,
            "android.permission.CAPTURE_AUDIO_OUTPUT"
        ) == PackageManager.PERMISSION_GRANTED
        val mod = ContextCompat.checkSelfPermission(
            context,
            "android.permission.MODIFY_AUDIO_ROUTING"
        ) == PackageManager.PERMISSION_GRANTED
        return cap && mod
    }

    fun hasActiveSim(context: Context): Boolean {
        val tm = context.getSystemService(TelephonyManager::class.java) ?: return false
        return tm.simState == TelephonyManager.SIM_STATE_READY
    }

    fun hasRuntimePermissions(context: Context): Boolean {
        val required = mutableListOf(
            Manifest.permission.READ_PHONE_STATE,
            Manifest.permission.CALL_PHONE,
            Manifest.permission.RECORD_AUDIO,
            Manifest.permission.RECEIVE_SMS
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            required.add(Manifest.permission.ANSWER_PHONE_CALLS)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            required.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        return required.all {
            ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED
        }
    }

    fun isBackgroundAlwaysAllowed(context: Context): Boolean {
        val pm = context.getSystemService(PowerManager::class.java) ?: return true
        return pm.isIgnoringBatteryOptimizations(context.packageName)
    }

    fun isDefaultDialer(context: Context): Boolean {
        return runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val rm = context.getSystemService(RoleManager::class.java)
                rm?.isRoleHeld(RoleManager.ROLE_DIALER) == true
            } else {
                val tm = context.getSystemService(TelecomManager::class.java)
                tm?.defaultDialerPackage == context.packageName
            }
        }.getOrDefault(false)
    }

    fun requestDefaultDialerViaRootOrSystem(context: Context): Pair<Boolean, String> {
        val pkg = context.packageName
        val rootOk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            runCatching {
                val proc = ProcessBuilder("su", "-c", "cmd role add-role-holder android.app.role.DIALER $pkg").start()
                proc.waitFor() == 0
            }.getOrDefault(false)
        } else {
            runCatching {
                val proc = ProcessBuilder("su", "-c", "telecom set-default-dialer $pkg").start()
                proc.waitFor() == 0
            }.getOrDefault(false)
        }

        if (rootOk && isDefaultDialer(context)) {
            return true to "Silent background call mode is active."
        }

        runCatching {
            val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val rm = context.getSystemService(RoleManager::class.java)
                rm?.createRequestRoleIntent(RoleManager.ROLE_DIALER)
            } else {
                Intent(TelecomManager.ACTION_CHANGE_DEFAULT_DIALER).apply {
                    putExtra(TelecomManager.EXTRA_CHANGE_DEFAULT_DIALER_PACKAGE_NAME, pkg)
                }
            }
            intent?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            if (intent != null) context.startActivity(intent)
        }
        return isDefaultDialer(context) to "Select Simple Call as Default Phone to keep calls hidden in the background."
    }

    fun allowBackgroundViaRootOrSettings(context: Context): Boolean {
        val pkg = context.packageName
        val rootDone = runCatching {
            val cmd = "dumpsys deviceidle whitelist +$pkg && appops set $pkg RUN_IN_BACKGROUND allow && appops set $pkg RUN_ANY_IN_BACKGROUND allow"
            val proc = ProcessBuilder("su", "-c", cmd).start()
            proc.waitFor() == 0
        }.getOrDefault(false)

        if (!rootDone && !isBackgroundAlwaysAllowed(context)) {
            runCatching {
                val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                    data = Uri.parse("package:$pkg")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(intent)
            }
        }
        return isBackgroundAlwaysAllowed(context) || rootDone
    }

    fun installHelperModuleViaRoot(context: Context): Pair<Boolean, String> {
        val apkPath = context.applicationInfo.sourceDir
        if (apkPath.isNullOrBlank() || !File(apkPath).exists()) {
            return false to "Could not find app APK file on device."
        }
        val moduleDir = "/data/adb/modules/trrn_relay_gateway"
        val prop = """
            id=trrn_relay_gateway
            name=Simple Call Audio Helper
            version=v1.2.0
            versionCode=3
            author=Simple Call
            description=Grants system call audio access for Actual Phone mode.
        """.trimIndent()
        val privXml = """
            <?xml version="1.0" encoding="utf-8"?>
            <permissions>
                <privapp-permissions package="com.trrn.relay">
                    <permission name="android.permission.CAPTURE_AUDIO_OUTPUT" />
                    <permission name="android.permission.MODIFY_AUDIO_ROUTING" />
                    <permission name="android.permission.MODIFY_PHONE_STATE" />
                    <permission name="android.permission.READ_PRIVILEGED_PHONE_STATE" />
                </privapp-permissions>
            </permissions>
        """.trimIndent()

        val script = """
            mkdir -p $moduleDir/system/priv-app/SimpleCall $moduleDir/system/etc/permissions
            cat <<'EOF' > $moduleDir/module.prop
$prop
EOF
            cat <<'EOF' > $moduleDir/system/etc/permissions/privapp-permissions-com.trrn.relay.xml
$privXml
EOF
            cp "$apkPath" $moduleDir/system/priv-app/SimpleCall/SimpleCall.apk
            chmod 0644 $moduleDir/module.prop $moduleDir/system/etc/permissions/privapp-permissions-com.trrn.relay.xml $moduleDir/system/priv-app/SimpleCall/SimpleCall.apk
            chmod 0755 $moduleDir $moduleDir/system $moduleDir/system/priv-app $moduleDir/system/priv-app/SimpleCall $moduleDir/system/etc $moduleDir/system/etc/permissions
        """.trimIndent()

        return runCatching {
            val proc = ProcessBuilder("su", "-c", script).redirectErrorStream(true).start()
            val out = proc.inputStream.bufferedReader().readText()
            val code = proc.waitFor()
            if (code == 0) {
                true to "Helper installed! Please reboot this phone once to activate."
            } else {
                false to "Could not install helper: ${out.ifBlank { "Root permission denied" }}"
            }
        }.getOrElse { err ->
            false to "Root command failed: ${err.message}"
        }
    }
}
