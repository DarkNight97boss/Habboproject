package com.eu.habbo.habbohotel.users;

import gnu.trove.map.hash.TIntIntHashMap;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** L'addebito è tutto o niente: mai saldi a zero al posto di un rifiuto. */
class CurrencyDebitTest {

    private static TIntIntHashMap diamonds(int amount) {
        TIntIntHashMap map = new TIntIntHashMap();
        map.put(5, amount);
        return map;
    }

    @Test
    void scalaSoloSeBastanoEntrambiISaldi() {
        TIntIntHashMap currencies = diamonds(10);

        assertFalse(HabboInfo.debit(currencies, 4, 5, 5, 1), "crediti insufficienti");
        assertFalse(HabboInfo.debit(currencies, 100, 5, 5, 11), "punti insufficienti");
        assertEquals(10, currencies.get(5), "un rifiuto non deve toccare i punti");

        assertTrue(HabboInfo.debit(currencies, 5, 5, 5, 10));
        assertEquals(0, currencies.get(5));
        assertFalse(HabboInfo.debit(currencies, 5, 0, 5, 1), "il secondo acquisto non passa");
    }

    @Test
    void rifiutaImportiNegativi() {
        TIntIntHashMap currencies = diamonds(10);

        assertFalse(HabboInfo.debit(currencies, 100, -1, 5, 0));
        assertFalse(HabboInfo.debit(currencies, 100, 0, 5, -1));
        assertEquals(10, currencies.get(5));
    }

    @Test
    void unaValutaMaiAvutaValeZero() {
        assertFalse(HabboInfo.debit(new TIntIntHashMap(), 100, 0, 103, 1));
        assertTrue(HabboInfo.debit(new TIntIntHashMap(), 0, 0, 103, 0));
    }
}
