#!/system/bin/sh
# Runs after boot completes as root to ensure all required permissions stay granted

MODDIR="${0%/*}"
PKG="com.trrn.relay"

while [ "$(getprop sys.boot_completed)" != "1" ]; do
  sleep 2
done
sleep 5

# Battery optimization & background run exemption
dumpsys deviceidle whitelist +"$PKG" >/dev/null 2>&1 || true
cmd appops set "$PKG" RUN_IN_BACKGROUND allow >/dev/null 2>&1 || true
cmd appops set "$PKG" RUN_ANY_IN_BACKGROUND allow >/dev/null 2>&1 || true
cmd appops set "$PKG" WAKE_LOCK allow >/dev/null 2>&1 || true

# Grant all runtime permissions needed for Actual Phone mode
for PERM in \
  android.permission.RECORD_AUDIO \
  android.permission.READ_PHONE_STATE \
  android.permission.CALL_PHONE \
  android.permission.ANSWER_PHONE_CALLS \
  android.permission.READ_CALL_LOG \
  android.permission.RECEIVE_SMS \
  android.permission.READ_SMS \
  android.permission.POST_NOTIFICATIONS
do
  pm grant "$PKG" "$PERM" >/dev/null 2>&1 || true
done
