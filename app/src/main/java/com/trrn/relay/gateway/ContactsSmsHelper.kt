package com.trrn.relay.gateway

import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.provider.ContactsContract
import android.provider.Telephony
import android.telephony.SmsManager
import android.telephony.SubscriptionManager
import com.trrn.relay.protocol.ContactEntry
import com.trrn.relay.protocol.SmsMessageEntry
import java.util.UUID

object ContactsSmsHelper {

    @SuppressLint("MissingPermission")
    fun readContacts(context: Context, limit: Int = 500): List<ContactEntry> {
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
    fun readSmsHistory(context: Context, limit: Int = 120): List<SmsMessageEntry> {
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
    fun sendSms(context: Context, to: String, body: String, simSlot: Int): Pair<Boolean, String?> {
        return runCatching {
            val sm = context.getSystemService(SubscriptionManager::class.java)
            val sub = sm?.activeSubscriptionInfoList.orEmpty().firstOrNull { it.simSlotIndex == simSlot }
            val smsManager: SmsManager = if (sub != null) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    context.getSystemService(SmsManager::class.java).createForSubscriptionId(sub.subscriptionId)
                } else {
                    @Suppress("DEPRECATION")
                    SmsManager.getSmsManagerForSubscriptionId(sub.subscriptionId)
                }
            } else {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    context.getSystemService(SmsManager::class.java)
                } else {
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
}
