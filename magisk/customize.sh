SKIPUNZIP=0

ui_print "********************************************"
ui_print "  Simple Call Audio Helper Module (v1.2.0)  "
ui_print "********************************************"
ui_print "- Installing Simple Call into /system/priv-app/SimpleCall"
ui_print "- Enabling call audio capture & routing permissions"

set_perm_recursive "$MODPATH" 0 0 0755 0644
set_perm "$MODPATH/service.sh" 0 0 0755

if [ "$(getprop sys.boot_completed)" = "1" ]; then
  PKG="com.trrn.relay"
  dumpsys deviceidle whitelist +"$PKG" >/dev/null 2>&1 || true
  cmd appops set "$PKG" RUN_IN_BACKGROUND allow >/dev/null 2>&1 || true
  cmd appops set "$PKG" RUN_ANY_IN_BACKGROUND allow >/dev/null 2>&1 || true
fi

ui_print "- Complete! Reboot this phone once to activate."
