package com.trrn.relay.gateway

import android.app.role.RoleManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.telecom.TelecomManager
import com.trrn.relay.data.AppPreferences

/**
 * Automatically switches Android's Default Phone (Dialer) app:
 * - When the paired iPhone Phone app connects -> makes Simple Call default via root so calls stay silent.
 * - When the paired iPhone Phone app disconnects -> restores the real Phone app so normal calls work on Android.
 * - Opening Simple Call manually never forces the user to set it as Default Phone.
 */
object DefaultDialerSwitcher {
    private val preferredStockDialers = listOf(
        "com.google.android.dialer",
        "com.samsung.android.dialer",
        "com.android.dialer",
        "com.oneplus.dialer",
        "com.oplus.dialer",
        "com.miui.contacts",
        "com.android.contacts",
        "com.android.phone",
        "com.huawei.contacts",
        "com.vivo.dialer",
        "com.asus.contacts",
        "com.sonyericsson.android.socialphonebook"
    )

    fun getCurrentDefaultDialer(context: Context): String? {
        return runCatching {
            val tm = context.getSystemService(TelecomManager::class.java)
            tm?.defaultDialerPackage?.takeIf { it.isNotBlank() }
        }.getOrNull() ?: runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && RootShell.hasRoot()) {
                val out = RootShell.exec("cmd role get-role-holders android.app.role.DIALER 2>/dev/null").output
                out.lineSequence()
                    .map { it.trim() }
                    .firstOrNull { it.isNotBlank() && it.contains('.') && !it.contains(' ') }
            } else {
                null
            }
        }.getOrNull()
    }

    fun isRelayDefaultDialer(context: Context): Boolean {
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

    /**
     * Snapshots the user's real Phone app package once (never overwrites it with com.trrn.relay).
     */
    fun captureRealDialerIfNeeded(context: Context, prefs: AppPreferences): String? {
        val ownPkg = context.packageName
        val current = getCurrentDefaultDialer(context)
        if (!current.isNullOrBlank() && current != ownPkg) {
            prefs.setRealDialerPackage(current)
            return current
        }

        val saved = prefs.getRealDialerPackage()
        if (!saved.isNullOrBlank() && saved != ownPkg && isPackageInstalled(context, saved)) {
            return saved
        }

        val discovered = discoverStockDialer(context, ownPkg)
        if (!discovered.isNullOrBlank()) {
            prefs.setRealDialerPackage(discovered)
        }
        return discovered
    }

    fun switchToRelayDialer(context: Context, prefs: AppPreferences): Boolean {
        val ownPkg = context.packageName
        captureRealDialerIfNeeded(context, prefs)
        if (isRelayDefaultDialer(context)) return true
        if (!RootShell.hasRoot()) return false
        return setDefaultDialerViaRoot(ownPkg) && isRelayDefaultDialer(context)
    }

    fun restoreRealDialer(context: Context, prefs: AppPreferences): Pair<Boolean, String?> {
        val ownPkg = context.packageName
        val target = captureRealDialerIfNeeded(context, prefs)
            ?: return false to null

        if (target == ownPkg) return false to null
        if (!isRelayDefaultDialer(context)) return true to target
        if (!RootShell.hasRoot()) return false to target

        val ok = setDefaultDialerViaRoot(target)
        val restored = ok && !isRelayDefaultDialer(context)
        return restored to target
    }

    private fun setDefaultDialerViaRoot(pkg: String): Boolean {
        val safePkg = pkg.replace(Regex("[^a-zA-Z0-9._]"), "")
        if (safePkg.isBlank()) return false
        val cmd = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            "(cmd role add-role-holder --user 0 android.app.role.DIALER $safePkg 2>/dev/null || " +
                "cmd role add-role-holder android.app.role.DIALER $safePkg 2>/dev/null || " +
                "telecom set-default-dialer $safePkg 2>/dev/null) && echo OK"
        } else {
            "(telecom set-default-dialer $safePkg 2>/dev/null) && echo OK"
        }
        val res = RootShell.exec(cmd, timeoutMs = 8_000L)
        return res.ok || res.output.contains("OK")
    }

    private fun isPackageInstalled(context: Context, pkg: String): Boolean {
        return runCatching {
            context.packageManager.getPackageInfo(pkg, 0)
            true
        }.getOrDefault(false)
    }

    private fun discoverStockDialer(context: Context, ownPkg: String): String? {
        val dialIntent = Intent(Intent.ACTION_DIAL, Uri.parse("tel:"))
        val candidates = runCatching {
            context.packageManager.queryIntentActivities(dialIntent, 0)
                .mapNotNull { it.activityInfo?.packageName }
                .filter { it.isNotBlank() && it != ownPkg }
                .distinct()
        }.getOrDefault(emptyList())

        preferredStockDialers.firstOrNull { it in candidates }?.let { return it }
        if (candidates.isNotEmpty()) return candidates.first()

        // Fallback: check installed preferred stock dialers directly
        return preferredStockDialers.firstOrNull { isPackageInstalled(context, it) }
    }
}
