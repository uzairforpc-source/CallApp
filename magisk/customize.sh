SKIPUNZIP=0

ui_print "************************************************"
ui_print "  Simple Call System Power Module (v1.8.1)      "
ui_print "************************************************"
ui_print "- Compatible with Magisk, KernelSU, and APatch"
ui_print "- Installing Simple Call as /system/priv-app"
ui_print "- Enabling privileged audio capture, routing, telecom & updates"

set_perm_recursive "$MODPATH" 0 0 0755 0644
set_perm "$MODPATH/service.sh" 0 0 0755

# Ensure clean SELinux file contexts for system/priv-app & permissions XML
if command -v chcon >/dev/null 2>&1; then
  chcon -R u:object_r:system_file:s0 "$MODPATH/system" >/dev/null 2>&1 || true
fi

if [ "$(getprop sys.boot_completed)" = "1" ]; then
  PKG="com.trrn.relay"
  dumpsys deviceidle whitelist +"$PKG" >/dev/null 2>&1 || true
  cmd appops set "$PKG" RUN_IN_BACKGROUND allow >/dev/null 2>&1 || true
  cmd appops set "$PKG" RUN_ANY_IN_BACKGROUND allow >/dev/null 2>&1 || true
  cmd appops set "$PKG" WAKE_LOCK allow >/dev/null 2>&1 || true
  cmd role add-role-holder android.app.role.DIALER "$PKG" >/dev/null 2>&1 || true
fi

ui_print "- Done! Reboot once to activate priv-app permissions."
ui_print "- Future APK updates (same signing key) install in-place"
ui_print "  using Settings -> Install Updated APK (no uninstall/reboot)."
