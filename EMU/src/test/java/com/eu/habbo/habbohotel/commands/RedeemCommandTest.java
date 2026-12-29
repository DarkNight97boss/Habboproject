package com.eu.habbo.habbohotel.commands;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class RedeemCommandTest {

    @Test
    void riconosceINomiRealiEScartaQuelliSenzaImporto() {
        for (String name : new String[]{"CF_10_coin_gold", "CFC_500_goldbar", "CF_diamond_1000", "PF_25", "DF_5_100", "CF_1500_suitcase2"}) {
            assertTrue(RedeemCommand.isRedeemable(name), name);
        }
        // Un nome illeggibile interrompeva il comando a metà: ora l'oggetto resta dov'è.
        for (String name : new String[]{"CF_", "CF_abc", "DF_5", "DF_x_1", "CF_diamond_", "PF_99999999999", "chair"}) {
            assertFalse(RedeemCommand.isRedeemable(name), name);
        }
    }
}
