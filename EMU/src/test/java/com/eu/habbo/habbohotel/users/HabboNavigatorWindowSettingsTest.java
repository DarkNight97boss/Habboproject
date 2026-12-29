package com.eu.habbo.habbohotel.users;

import com.eu.habbo.habbohotel.navigation.DisplayMode;
import com.eu.habbo.habbohotel.navigation.ListMode;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class HabboNavigatorWindowSettingsTest {

    @Test
    void leCategorieInventateDalClientHannoUnTetto() {
        HabboNavigatorWindowSettings settings = new HabboNavigatorWindowSettings(1);

        assertTrue(settings.acceptsCategory("popular"));
        assertFalse(settings.acceptsCategory(""));
        assertFalse(settings.acceptsCategory("x".repeat(HabboNavigatorWindowSettings.MAX_CATEGORY_LENGTH + 1)));

        for (int i = 0; i < HabboNavigatorWindowSettings.MAX_DISPLAY_MODES; i++) {
            settings.addDisplayMode("c" + i, new HabboNavigatorPersonalDisplayMode(ListMode.LIST, DisplayMode.VISIBLE));
        }
        assertFalse(settings.acceptsCategory("una-in-piu"));
    }
}
