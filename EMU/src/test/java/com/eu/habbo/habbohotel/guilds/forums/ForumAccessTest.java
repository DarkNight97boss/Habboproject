package com.eu.habbo.habbohotel.guilds.forums;

import com.eu.habbo.habbohotel.guilds.GuildRank;
import com.eu.habbo.habbohotel.guilds.SettingsState;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ForumAccessTest {

    private static final ForumThreadState VISIBLE = ForumThreadState.fromValue(1);
    private static final ForumThreadState HIDDEN = ForumThreadState.fromValue(10);
    private static final ForumThreadState DELETED = ForumThreadState.fromValue(20);

    private static ForumAccess access(SettingsState all, GuildRank rank) {
        return new ForumAccess(all, all, all, all, false, rank, false);
    }

    private static ForumAccess moderator(GuildRank rank, boolean staff) {
        return new ForumAccess(SettingsState.EVERYONE, SettingsState.EVERYONE, SettingsState.EVERYONE, SettingsState.ADMINS, false, rank, staff);
    }

    @Test
    void unForumPerMembriNonSiLeggeDaFuori() {
        assertFalse(access(SettingsState.MEMBERS, null).read);
        assertTrue(access(SettingsState.MEMBERS, GuildRank.MEMBER).read);
        assertTrue(access(SettingsState.EVERYONE, null).read);
    }

    @Test
    void unaRichiestaInAttesaNonEUnIscrizione() {
        assertFalse(access(SettingsState.MEMBERS, GuildRank.REQUESTED).read);
        assertFalse(access(SettingsState.MEMBERS, GuildRank.REQUESTED).postMessages);
        assertFalse(access(SettingsState.MEMBERS, GuildRank.DELETED).postThreads);
    }

    @Test
    void amministratoriEProprietario() {
        assertFalse(access(SettingsState.ADMINS, GuildRank.MEMBER).read);
        assertTrue(access(SettingsState.ADMINS, GuildRank.ADMIN).moderate);
        assertFalse(access(SettingsState.OWNER, GuildRank.ADMIN).moderate);
        assertTrue(new ForumAccess(SettingsState.OWNER, SettingsState.OWNER, SettingsState.OWNER, SettingsState.OWNER, true, null, false).moderate);
        assertFalse(access(SettingsState.EVERYONE, GuildRank.MEMBER).moderate, "moderare richiede almeno il grado di amministratore");
    }

    @Test
    void chiNonLeggeNonScrive() {
        ForumAccess outsider = new ForumAccess(SettingsState.MEMBERS, SettingsState.EVERYONE, SettingsState.EVERYONE, SettingsState.ADMINS, false, null, false);
        assertFalse(outsider.postMessages);
        assertFalse(outsider.postThreads);
    }

    @Test
    void gliAmministratoriDelGruppoNascondonoERipristinano() {
        ForumAccess admin = moderator(GuildRank.ADMIN, false);

        assertEquals(HIDDEN, admin.resolveModeration(VISIBLE, 10, true));
        assertEquals(VISIBLE, admin.resolveModeration(HIDDEN, 1, true));
        assertEquals(DELETED, admin.resolveModeration(VISIBLE, 20, false));
        assertNull(admin.resolveModeration(VISIBLE, 20, true), "eliminare un messaggio resta allo staff");
        assertNull(admin.resolveModeration(VISIBLE, 99, false), "stato inventato");
        assertNull(moderator(GuildRank.MEMBER, false).resolveModeration(VISIBLE, 10, true));
    }

    @Test
    void laDecisioneDelloStaffNonSiAnnullaDalGruppo() {
        ForumThreadState byStaff = moderator(null, true).resolveModeration(VISIBLE, 10, true);

        assertEquals(DELETED, byStaff);
        assertNull(moderator(GuildRank.ADMIN, false).resolveModeration(byStaff, 1, true));
        assertEquals(VISIBLE, moderator(null, true).resolveModeration(byStaff, 1, true));
    }

    @Test
    void soloNascostiEdEliminatiSonoRiservati() {
        assertFalse(ForumThreadState.OPEN.isHidden());
        assertFalse(VISIBLE.isHidden());
        assertTrue(HIDDEN.isHidden());
        assertTrue(DELETED.isHidden());
    }
}
