package com.trrn.relay

import com.trrn.relay.protocol.BackoffCalculator
import com.trrn.relay.protocol.EmergencyGuard
import com.trrn.relay.protocol.TrrnConstants
import com.trrn.relay.protocol.UdpAudioCipher
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TrrnProtocolTest {
    @Test
    fun emergencyNumbersAreBlocked() {
        assertTrue(EmergencyGuard.isEmergencyNumber("911"))
        assertTrue(EmergencyGuard.isEmergencyNumber("112"))
        assertTrue(EmergencyGuard.isEmergencyNumber("999"))
        assertFalse(EmergencyGuard.isEmergencyNumber("+14155550199"))
    }

    @Test
    fun exponentialBackoffScalesAndCaps() {
        assertEquals(1000L, BackoffCalculator.nextDelayMs(0))
        assertEquals(2000L, BackoffCalculator.nextDelayMs(1))
        assertEquals(4000L, BackoffCalculator.nextDelayMs(2))
        assertEquals(30000L, BackoffCalculator.nextDelayMs(6))
    }

    @Test
    fun udpAudioCipherRoundTripsPcmFrame() {
        val cipher = UdpAudioCipher("tok_test_secret_123")
        val pcm = ByteArray(TrrnConstants.PCM_BYTES_PER_FRAME) { (it % 127).toByte() }
        val packet = cipher.encryptFrame(pcm, 7, 1000)
        val decrypted = cipher.decryptFrame(packet, packet.size)
        assertNotNull(decrypted)
        assertEquals(7, decrypted!!.first)
        assertArrayEquals(pcm, decrypted.second)
    }
}
