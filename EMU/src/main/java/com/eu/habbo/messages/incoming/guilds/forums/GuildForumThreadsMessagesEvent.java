package com.eu.habbo.messages.incoming.guilds.forums;

import com.eu.habbo.habbohotel.guilds.forums.ForumAccess;
import com.eu.habbo.Emulator;
import com.eu.habbo.habbohotel.guilds.Guild;
import com.eu.habbo.habbohotel.guilds.forums.ForumThread;
import com.eu.habbo.messages.incoming.MessageHandler;
import com.eu.habbo.messages.outgoing.generic.alerts.BubbleAlertComposer;
import com.eu.habbo.messages.outgoing.generic.alerts.BubbleAlertKeys;
import com.eu.habbo.messages.outgoing.guilds.forums.GuildForumCommentsComposer;
import com.eu.habbo.messages.outgoing.guilds.forums.GuildForumDataComposer;
import com.eu.habbo.messages.outgoing.handshake.ConnectionErrorComposer;



public class GuildForumThreadsMessagesEvent extends MessageHandler {
    @Override
    public int getRatelimit() {
        return 500;
    }

    @Override
    public void handle() throws Exception {
        int guildId = packet.readInt();
        int threadId = packet.readInt();
        int index = packet.readInt(); // 40
        int limit = packet.readInt(); // 20


        Guild guild = Emulator.getGameEnvironment().getGuildManager().getGuild(guildId);
        ForumThread thread = ForumThread.getById(threadId);
        // Il thread deve appartenere al gruppo su cui si valutano i permessi (IDOR).
        if (guild == null || thread == null || !guild.hasForum() || thread.getGuildId() != guildId) {
            this.client.sendResponse(new ConnectionErrorComposer(404));
            return;
        }
        ForumAccess access = ForumAccess.of(guild, this.client.getHabbo());

        if (access.moderate || (access.read && !thread.getState().isHidden())) {
            this.client.sendResponse(new GuildForumCommentsComposer(guildId, threadId, index, thread.getComments(limit, index), access.moderate));
            this.client.sendResponse(new GuildForumDataComposer(guild, this.client.getHabbo()));
        }
        else {
            this.client.sendResponse(new BubbleAlertComposer(BubbleAlertKeys.FORUMS_ACCESS_DENIED.key).compose());
        }
    }
}