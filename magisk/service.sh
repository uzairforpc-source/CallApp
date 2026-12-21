#!/system/bin/sh
# Runs after boot completes as root (Magisk / KernelSU / APatch)
# Keeps permissions active and auto-starts Simple Call without forcing Default Phone
# (Default Phone switches automatically to Simple Call when iPhone connects,
#  and switches back to the real Phone app when iPhone disconnects.)

MODDIR="${0%/*}"
PKG="com.trrn.relay"

while [ "$(getprop sys.boot_completed)" != "1" ]; do
  sleep 2
done
sleep 6

# Battery optimization & background execution exemptions
dumpsys deviceidle whitelist +"$PKG" >/dev/null 2>&1 || true
cmd appops set "$PKG" RUN_IN_BACKGROUND allow >/dev/null 2>&1 || true
cmd appops set "$PKG" RUN_ANY_IN_BACKGROUND allow >/dev/null 2>&1 || true
cmd appops set "$PKG" WAKE_LOCK allow >/dev/null 2>&1 || true
cmd appops set "$PKG" RECORD_AUDIO allow >/dev/null 2>&1 || true
cmd appops set "$PKG" CALL_PHONE allow >/dev/null 2>&1 || true
cmd appops set "$PKG" SEND_SMS allow >/dev/null 2>&1 || true
cmd appops set "$PKG" RECEIVE_SMS allow >/dev/null 2>&1 || true
cmd appops set "$PKG" WRITE_SETTINGS allow >/dev/null 2>&1 || true

# Grant required runtime & privileged audio permissions (best-effort)
for PERM in \
  android.permission.RECORD_AUDIO \
  android.permission.MODIFY_AUDIO_SETTINGS \
  android.permission.MODIFY_AUDIO_ROUTING \
  android.permission.CAPTURE_AUDIO_OUTPUT \
  android.permission.READ_PHONE_STATE \
  android.permission.CALL_PHONE \
  android.permission.ANSWER_PHONE_CALLS \
  android.permission.READ_CALL_LOG \
  android.permission.RECEIVE_SMS \
  android.permission.READ_SMS \
  android.permission.SEND_SMS \
  android.permission.READ_CONTACTS \
  android.permission.POST_NOTIFICATIONS \
  android.permission.ACCESS_COARSE_LOCATION \
  android.permission.ACCESS_FINE_LOCATION \
  android.permission.NEARBY_WIFI_DEVICES
do
  pm grant "$PKG" "$PERM" >/dev/null 2>&1 || true
done

# Auto-start the gateway foreground service so Wi-Fi/Hotspot & pairing work right after reboot
am start-foreground-service -n "$PKG/.gateway.GatewayForegroundService" >/dev/null 2>&1 || \
  am startservice -n "$PKG/.gateway.GatewayForegroundService" >/dev/null 2>&1 || true
