package com.eu.habbo.habbohotel.guilds.forums;

import com.eu.habbo.Emulator;
import com.eu.habbo.habbohotel.guilds.Guild;
import com.eu.habbo.habbohotel.guilds.GuildMember;
import com.eu.habbo.habbohotel.guilds.GuildRank;
import com.eu.habbo.habbohotel.guilds.SettingsState;
import com.eu.habbo.habbohotel.permissions.Permission;
import com.eu.habbo.habbohotel.users.Habbo;

/**
 * Cosa può fare un utente nel forum di un gruppo. Un solo punto di decisione per tutti gli
 * handler: prima ognuno rifaceva il calcolo a modo suo, la lettura non era controllata e una
 * richiesta di iscrizione in attesa (rank REQUESTED) valeva come iscrizione.
 */
public final class ForumAccess {
    public final boolean read;
    public final boolean postMessages;
    public final boolean postThreads;
    /** Modera come gruppo o come staff. */
    public final boolean moderate;
    /** Modera per ruolo nel gruppo, indipendentemente dai permessi staff. */
    public final boolean guildModerator;
    public final boolean member;
    public final boolean admin;
    public final boolean owner;
    public final boolean staff;

    ForumAccess(SettingsState read, SettingsState postMessages, SettingsState postThreads, SettingsState moderate,
                boolean owner, GuildRank rank, boolean staff) {
        this.owner = owner;
        this.staff = staff;
        this.admin = owner || (rank != null && rank.type < GuildRank.MEMBER.type);
        this.member = this.admin || rank == GuildRank.MEMBER;
        this.read = this.allows(read);
        this.postMessages = this.read && this.allows(postMessages);
        this.postThreads = this.read && this.allows(postThreads);
        // Si modera almeno da amministratori, anche se l'impostazione salvata è più larga.
        this.guildModerator = moderate == SettingsState.OWNER ? owner : this.admin;
        this.moderate = this.guildModerator || staff;
    }

    public static ForumAccess of(Guild guild, Habbo habbo) {
        int userId = habbo.getHabboInfo().getId();
        GuildMember membership = Emulator.getGameEnvironment().getGuildManager().getGuildMember(guild.getId(), userId);

        return new ForumAccess(guild.canReadForum(), guild.canPostMessages(), guild.canPostThreads(), guild.canModForum(),
                guild.getOwnerId() == userId, membership == null ? null : membership.getRank(),
                habbo.hasPermission(Permission.ACC_MODTOOL_TICKET_Q));
    }

    private boolean allows(SettingsState required) {
        if (this.staff || this.owner) return true;

        switch (required) {
            case EVERYONE:
                return true;
            case MEMBERS:
                return this.member;
            case ADMINS:
                return this.admin;
            default:
                return false;
        }
    }

    /**
     * Stato da salvare per una richiesta di moderazione, o {@code null} se va rifiutata.
     *
     * Il client usa 1 per ripristinare, 10 per nascondere e 20 per l'eliminazione definitiva
     * ("eliminato da un moderatore"), quindi:
     * - dal 20 si torna indietro solo con i permessi staff;
     * - un singolo messaggio va a 20 solo per mano dello staff;
     * - quando a nascondere è lo staff esterno al gruppo si salva 20, così gli amministratori
     *   del gruppo non possono annullarne la decisione.
     */
    public ForumThreadState resolveModeration(ForumThreadState current, int requested, boolean singleMessage) {
        if (!this.moderate) return null;
        if (requested != 0 && requested != 1 && requested != 10 && requested != 20) return null;
        if (!this.staff && (current == ForumThreadState.fromValue(20) || (requested == 20 && singleMessage))) return null;
        if (requested == 10 && !this.guildModerator) requested = 20;

        return ForumThreadState.fromValue(requested);
    }
}
