package com.trrn.relay.gateway

import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.provider.CallLog
import android.provider.ContactsContract
import android.provider.Telephony
import android.telephony.SmsManager
import android.telephony.SubscriptionManager
import com.trrn.relay.protocol.CallLogEntry
import com.trrn.relay.protocol.ContactEntry
import com.trrn.relay.protocol.SmsMessageEntry
import java.text.DateFormat
import java.util.Date
import java.util.UUID

object ContactsSmsHelper {

    @SuppressLint("MissingPermission")
    fun readContacts(context: Context, limit: Int = 5000): List<ContactEntry> {
        val result = linkedMapOf<String, ContactEntry>()
        runCatching {
            val projection = arrayOf(
                ContactsContract.CommonDataKinds.Phone.CONTACT_ID,
                ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                ContactsContract.CommonDataKinds.Phone.NUMBER
            )
            context.contentResolver.query(
                ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                projection,
                null,
                null,
                "${ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME} ASC"
            )?.use { cursor ->
                val idIdx = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.CONTACT_ID)
                val nameIdx = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME)
                val numIdx = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER)
                while (cursor.moveToNext() && result.size < limit) {
                    val rawNum = if (numIdx >= 0) cursor.getString(numIdx).orEmpty() else ""
                    val cleanNum = rawNum.replace(Regex("[^\\d+*#]"), "")
                    if (cleanNum.isBlank()) continue
                    val key = cleanNum.filter { it.isDigit() }.takeLast(10).ifEmpty { cleanNum }
                    if (result.containsKey(key)) continue
                    val name = (if (nameIdx >= 0) cursor.getString(nameIdx) else null)
                        ?.takeIf { it.isNotBlank() } ?: cleanNum
                    val id = if (idIdx >= 0) "${cursor.getString(idIdx)}-$key" else key
                    result[key] = ContactEntry(id = id, name = name, phone = cleanNum)
                }
            }
        }
        return result.values.toList()
    }

    @SuppressLint("MissingPermission")
    fun readSmsHistory(context: Context, limit: Int = 2000): List<SmsMessageEntry> {
        val messages = mutableListOf<SmsMessageEntry>()
        runCatching {
            val projection = arrayOf(
                Telephony.Sms._ID,
                Telephony.Sms.ADDRESS,
                Telephony.Sms.BODY,
                Telephony.Sms.TYPE,
                Telephony.Sms.DATE,
                Telephony.Sms.SUBSCRIPTION_ID
            )
            val subSlotMap = runCatching {
                val sm = context.getSystemService(SubscriptionManager::class.java)
                sm?.activeSubscriptionInfoList.orEmpty().associate { it.subscriptionId to it.simSlotIndex }
            }.getOrDefault(emptyMap())

            context.contentResolver.query(
                Telephony.Sms.CONTENT_URI,
                projection,
                null,
                null,
                "${Telephony.Sms.DATE} DESC"
            )?.use { cursor ->
                val idIdx = cursor.getColumnIndex(Telephony.Sms._ID)
                val addrIdx = cursor.getColumnIndex(Telephony.Sms.ADDRESS)
                val bodyIdx = cursor.getColumnIndex(Telephony.Sms.BODY)
                val typeIdx = cursor.getColumnIndex(Telephony.Sms.TYPE)
                val dateIdx = cursor.getColumnIndex(Telephony.Sms.DATE)
                val subIdx = cursor.getColumnIndex(Telephony.Sms.SUBSCRIPTION_ID)

                while (cursor.moveToNext() && messages.size < limit) {
                    val type = if (typeIdx >= 0) cursor.getInt(typeIdx) else Telephony.Sms.MESSAGE_TYPE_INBOX
                    if (type != Telephony.Sms.MESSAGE_TYPE_INBOX && type != Telephony.Sms.MESSAGE_TYPE_SENT) {
                        continue
                    }
                    val address = if (addrIdx >= 0) cursor.getString(addrIdx).orEmpty() else ""
                    val body = if (bodyIdx >= 0) cursor.getString(bodyIdx).orEmpty() else ""
                    if (address.isBlank() || body.isBlank()) continue
                    val id = if (idIdx >= 0) "sms-${cursor.getString(idIdx)}" else UUID.randomUUID().toString()
                    val date = if (dateIdx >= 0) cursor.getLong(dateIdx) else System.currentTimeMillis()
                    val subId = if (subIdx >= 0) cursor.getInt(subIdx) else -1
                    val slot = subSlotMap[subId] ?: 0
                    messages.add(
                        SmsMessageEntry(
                            id = id,
                            address = address,
                            body = body,
                            direction = if (type == Telephony.Sms.MESSAGE_TYPE_SENT) "out" else "in",
                            timestamp = date,
                            simSlot = slot
                        )
                    )
                }
            }
        }
        return messages.sortedBy { it.timestamp }
    }

    @SuppressLint("MissingPermission")
    fun readSmsSince(context: Context, sinceTimestampMs: Long, limit: Int = 200): List<SmsMessageEntry> {
        if (sinceTimestampMs <= 0L) {
            return readSmsHistory(context, limit = limit.coerceAtMost(400))
        }
        val messages = mutableListOf<SmsMessageEntry>()
        runCatching {
            val projection = arrayOf(
                Telephony.Sms._ID,
                Telephony.Sms.ADDRESS,
                Telephony.Sms.BODY,
                Telephony.Sms.TYPE,
                Telephony.Sms.DATE,
                Telephony.Sms.SUBSCRIPTION_ID
            )
            val subSlotMap = runCatching {
                val sm = context.getSystemService(SubscriptionManager::class.java)
                sm?.activeSubscriptionInfoList.orEmpty().associate { it.subscriptionId to it.simSlotIndex }
            }.getOrDefault(emptyMap())

            context.contentResolver.query(
                Telephony.Sms.CONTENT_URI,
                projection,
                "${Telephony.Sms.DATE} > ?",
                arrayOf(sinceTimestampMs.toString()),
                "${Telephony.Sms.DATE} DESC"
            )?.use { cursor ->
                val idIdx = cursor.getColumnIndex(Telephony.Sms._ID)
                val addrIdx = cursor.getColumnIndex(Telephony.Sms.ADDRESS)
                val bodyIdx = cursor.getColumnIndex(Telephony.Sms.BODY)
                val typeIdx = cursor.getColumnIndex(Telephony.Sms.TYPE)
                val dateIdx = cursor.getColumnIndex(Telephony.Sms.DATE)
                val subIdx = cursor.getColumnIndex(Telephony.Sms.SUBSCRIPTION_ID)

                while (cursor.moveToNext() && messages.size < limit) {
                    val type = if (typeIdx >= 0) cursor.getInt(typeIdx) else Telephony.Sms.MESSAGE_TYPE_INBOX
                    if (type != Telephony.Sms.MESSAGE_TYPE_INBOX && type != Telephony.Sms.MESSAGE_TYPE_SENT) {
                        continue
                    }
                    val address = if (addrIdx >= 0) cursor.getString(addrIdx).orEmpty() else ""
                    val body = if (bodyIdx >= 0) cursor.getString(bodyIdx).orEmpty() else ""
                    if (address.isBlank() || body.isBlank()) continue
                    val id = if (idIdx >= 0) "sms-${cursor.getString(idIdx)}" else UUID.randomUUID().toString()
                    val date = if (dateIdx >= 0) cursor.getLong(dateIdx) else System.currentTimeMillis()
                    val subId = if (subIdx >= 0) cursor.getInt(subIdx) else -1
                    val slot = subSlotMap[subId] ?: 0
                    messages.add(
                        SmsMessageEntry(
                            id = id,
                            address = address,
                            body = body,
                            direction = if (type == Telephony.Sms.MESSAGE_TYPE_SENT) "out" else "in",
                            timestamp = date,
                            simSlot = slot
                        )
                    )
                }
            }
        }
        return messages.sortedBy { it.timestamp }
    }

    @SuppressLint("MissingPermission")
    fun sendSms(context: Context, to: String, body: String, simSlot: Int): Pair<Boolean, String?> {
        return runCatching {
            val sm = context.getSystemService(SubscriptionManager::class.java)
            val sub = sm?.activeSubscriptionInfoList.orEmpty().firstOrNull { it.simSlotIndex == simSlot }
            val smsManager: SmsManager = if (sub != null) {
                val modern = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    context.getSystemService(SmsManager::class.java)?.createForSubscriptionId(sub.subscriptionId)
                } else {
                    null
                }
                modern ?: run {
                    @Suppress("DEPRECATION")
                    SmsManager.getSmsManagerForSubscriptionId(sub.subscriptionId)
                }
            } else {
                val modern = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    context.getSystemService(SmsManager::class.java)
                } else {
                    null
                }
                modern ?: run {
                    @Suppress("DEPRECATION")
                    SmsManager.getDefault()
                }
            }
            val parts = smsManager.divideMessage(body)
            if (parts.size > 1) {
                smsManager.sendMultipartTextMessage(to, null, parts, null, null)
            } else {
                smsManager.sendTextMessage(to, null, body, null, null)
            }
            true to null
        }.getOrElse { err ->
            false to (err.message ?: "Failed to send SMS")
        }
    }

    @SuppressLint("MissingPermission")
    fun readCallLog(context: Context, limit: Int = 500): List<CallLogEntry> {
        val entries = mutableListOf<CallLogEntry>()
        runCatching {
            val projection = arrayOf(
                CallLog.Calls._ID,
                CallLog.Calls.NUMBER,
                CallLog.Calls.TYPE,
                CallLog.Calls.DURATION,
                CallLog.Calls.DATE,
                CallLog.Calls.PHONE_ACCOUNT_ID
            )
            val formatter = DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT)
            val slotByAccountId = runCatching {
                val sm = context.getSystemService(SubscriptionManager::class.java)
                sm?.activeSubscriptionInfoList.orEmpty().associate { it.iccId.orEmpty() to it.simSlotIndex }
            }.getOrDefault(emptyMap())

            context.contentResolver.query(
                CallLog.Calls.CONTENT_URI,
                projection,
                null,
                null,
                "${CallLog.Calls.DATE} DESC"
            )?.use { cursor ->
                val idIdx = cursor.getColumnIndex(CallLog.Calls._ID)
                val numIdx = cursor.getColumnIndex(CallLog.Calls.NUMBER)
                val typeIdx = cursor.getColumnIndex(CallLog.Calls.TYPE)
                val durIdx = cursor.getColumnIndex(CallLog.Calls.DURATION)
                val dateIdx = cursor.getColumnIndex(CallLog.Calls.DATE)
                val acctIdx = cursor.getColumnIndex(CallLog.Calls.PHONE_ACCOUNT_ID)

                while (cursor.moveToNext() && entries.size < limit) {
                    val number = if (numIdx >= 0) cursor.getString(numIdx).orEmpty() else ""
                    if (number.isBlank()) continue
                    val rawType = if (typeIdx >= 0) cursor.getInt(typeIdx) else CallLog.Calls.OUTGOING_TYPE
                    val callType = when (rawType) {
                        CallLog.Calls.INCOMING_TYPE -> "incoming"
                        CallLog.Calls.MISSED_TYPE -> "missed"
                        CallLog.Calls.REJECTED_TYPE, CallLog.Calls.BLOCKED_TYPE -> "rejected"
                        else -> "outgoing"
                    }
                    val duration = if (durIdx >= 0) cursor.getInt(durIdx) else 0
                    val dateMs = if (dateIdx >= 0) cursor.getLong(dateIdx) else System.currentTimeMillis()
                    val acct = if (acctIdx >= 0) cursor.getString(acctIdx).orEmpty() else ""
                    val simSlot = slotByAccountId.entries.firstOrNull { it.key.isNotEmpty() && acct.contains(it.key) }?.value ?: 0
                    val id = if (idIdx >= 0) "log-${cursor.getString(idIdx)}" else "log-$dateMs-$number"
                    entries.add(
                        CallLogEntry(
                            id = id,
                            number = number,
                            simSlot = simSlot,
                            callType = callType,
                            durationSec = duration,
                            timestampMs = dateMs,
                            timestamp = formatter.format(Date(dateMs))
                        )
                    )
                }
            }
        }
        return entries
    }

    @SuppressLint("MissingPermission")
    fun readCallLogSince(context: Context, sinceTimestampMs: Long, limit: Int = 100): List<CallLogEntry> {
        if (sinceTimestampMs <= 0L) {
            return readCallLog(context, limit = limit.coerceAtMost(300))
        }
        val entries = mutableListOf<CallLogEntry>()
        runCatching {
            val projection = arrayOf(
                CallLog.Calls._ID,
                CallLog.Calls.NUMBER,
                CallLog.Calls.TYPE,
                CallLog.Calls.DURATION,
                CallLog.Calls.DATE,
                CallLog.Calls.PHONE_ACCOUNT_ID
            )
            val formatter = DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT)
            val slotByAccountId = runCatching {
                val sm = context.getSystemService(SubscriptionManager::class.java)
                sm?.activeSubscriptionInfoList.orEmpty().associate { it.iccId.orEmpty() to it.simSlotIndex }
            }.getOrDefault(emptyMap())

            context.contentResolver.query(
                CallLog.Calls.CONTENT_URI,
                projection,
                "${CallLog.Calls.DATE} > ?",
                arrayOf(sinceTimestampMs.toString()),
                "${CallLog.Calls.DATE} DESC"
            )?.use { cursor ->
                val idIdx = cursor.getColumnIndex(CallLog.Calls._ID)
                val numIdx = cursor.getColumnIndex(CallLog.Calls.NUMBER)
                val typeIdx = cursor.getColumnIndex(CallLog.Calls.TYPE)
                val durIdx = cursor.getColumnIndex(CallLog.Calls.DURATION)
                val dateIdx = cursor.getColumnIndex(CallLog.Calls.DATE)
                val acctIdx = cursor.getColumnIndex(CallLog.Calls.PHONE_ACCOUNT_ID)

                while (cursor.moveToNext() && entries.size < limit) {
                    val number = if (numIdx >= 0) cursor.getString(numIdx).orEmpty() else ""
                    if (number.isBlank()) continue
                    val rawType = if (typeIdx >= 0) cursor.getInt(typeIdx) else CallLog.Calls.OUTGOING_TYPE
                    val callType = when (rawType) {
                        CallLog.Calls.INCOMING_TYPE -> "incoming"
                        CallLog.Calls.MISSED_TYPE -> "missed"
                        CallLog.Calls.REJECTED_TYPE, CallLog.Calls.BLOCKED_TYPE -> "rejected"
                        else -> "outgoing"
                    }
                    val duration = if (durIdx >= 0) cursor.getInt(durIdx) else 0
                    val dateMs = if (dateIdx >= 0) cursor.getLong(dateIdx) else System.currentTimeMillis()
                    val acct = if (acctIdx >= 0) cursor.getString(acctIdx).orEmpty() else ""
                    val simSlot = slotByAccountId.entries.firstOrNull { it.key.isNotEmpty() && acct.contains(it.key) }?.value ?: 0
                    val id = if (idIdx >= 0) "log-${cursor.getString(idIdx)}" else "log-$dateMs-$number"
                    entries.add(
                        CallLogEntry(
                            id = id,
                            number = number,
                            simSlot = simSlot,
                            callType = callType,
                            durationSec = duration,
                            timestampMs = dateMs,
                            timestamp = formatter.format(Date(dateMs))
                        )
                    )
                }
            }
        }
        return entries
    }
}
