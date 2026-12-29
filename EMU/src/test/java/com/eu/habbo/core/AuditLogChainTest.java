package com.eu.habbo.core;

import org.junit.jupiter.api.Test;

import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;

/** La firma di una riga deve coprire ogni colonna e non dipendere da dove cadono i separatori. */
class AuditLogChainTest {

    private static final SecretKeySpec KEY = new SecretKeySpec("chiave-di-prova".getBytes(StandardCharsets.UTF_8), "HmacSHA256");

    private static String v2(String actorName, String action, String target, String detail) {
        return AuditLog.signWithKey(AuditLog.encodeV2(100, 7, actorName, action, target, detail, "prev"), KEY);
    }

    @Test
    void cambiareIlNomeDellAttoreInvalidaLaRiga() {
        String stored = v2("mario", "GIVE_CREDITS", "user:42", "amount=1000");

        assertEquals(2, AuditLog.signatureVersion(KEY, stored, 100, 7, "mario", "GIVE_CREDITS", "user:42", "amount=1000", "prev"));
        assertEquals(0, AuditLog.signatureVersion(KEY, stored, 100, 7, "luigi", "GIVE_CREDITS", "user:42", "amount=1000", "prev"));
    }

    @Test
    void spostareUnSeparatoreTraDueColonneInvalidaLaRiga() {
        assertNotEquals(v2("a", "TRADE", "user:1|x", "y"), v2("a", "TRADE", "user:1", "x|y"));
        assertNotEquals(v2("a", "TRADE", "1:x", ""), v2("a", "TRADE", "", "1:x"));
    }

    @Test
    void leRigheVecchieRestanoVerificabiliMaRiconoscibili() {
        String legacy = AuditLog.signWithKey("100|7|TRADE|user:1|items=1|prev", KEY);

        assertEquals(1, AuditLog.signatureVersion(KEY, legacy, 100, 7, "mario", "TRADE", "user:1", "items=1", "prev"));
        assertEquals(0, AuditLog.signatureVersion(KEY, legacy, 100, 7, "mario", "TRADE", "user:2", "items=1", "prev"));
    }

    @Test
    void unaFirmaMancanteNonVale() {
        assertEquals(0, AuditLog.signatureVersion(KEY, "", 1, 1, "", "", "", "", ""));
        assertEquals(0, AuditLog.signatureVersion(KEY, null, 1, 1, "", "", "", "", ""));
    }
}
