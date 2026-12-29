package com.eu.habbo.messages.incoming.furnieditor;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class FurniEditorUpdateEventTest {

    @Test
    void riconosceINomiCheValgonoValuta() {
        for (String name : new String[]{"CF_1000", "CFC_50", "PF_1", "DF_5_1", "CF_diamond_100", "cf_1", " CF_1"}) {
            assertTrue(FurniEditorUpdateEvent.isCurrencyName(name), name);
        }
        for (String name : new String[]{"chair_basic", "CFX_1", "xCF_1", "", null}) {
            assertFalse(FurniEditorUpdateEvent.isCurrencyName(name), String.valueOf(name));
        }
    }
}
