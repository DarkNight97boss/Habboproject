package com.eu.habbo.messages.incoming.guilds.forums;

import com.eu.habbo.habbohotel.guilds.forums.ForumAccess;
import com.eu.habbo.Emulator;
import com.eu.habbo.habbohotel.guilds.Guild;
import com.eu.habbo.habbohotel.guilds.forums.ForumThread;
import com.eu.habbo.habbohotel.guilds.forums.ForumThreadComment;
import com.eu.habbo.messages.incoming.MessageHandler;
import com.eu.habbo.messages.outgoing.guilds.forums.GuildForumAddCommentComposer;
import com.eu.habbo.messages.outgoing.guilds.forums.GuildForumThreadMessagesComposer;
import com.eu.habbo.messages.outgoing.handshake.ConnectionErrorComposer;


public class GuildForumPostThreadEvent extends MessageHandler {

    @Override
    public int getRatelimit() {
        return 1000;
    }
    
    @Override
    public void handle() throws Exception {
        int guildId = this.packet.readInt();
        int threadId = this.packet.readInt();
        String subject = Emulator.getGameEnvironment().getWordFilter().filter(this.packet.readString(), this.client.getHabbo());
        String message = Emulator.getGameEnvironment().getWordFilter().filter(this.packet.readString(), this.client.getHabbo());

        Guild guild = Emulator.getGameEnvironment().getGuildManager().getGuild(guildId);

        if (guild == null || !guild.hasForum()) {
            this.client.sendResponse(new ConnectionErrorComposer(404));
            return;
        }

        if (message.length() < 10 || message.length() > 4000 || (threadId == 0 && (subject.length() < 10 || subject.length() > 120))) {
            this.client.sendResponse(new ConnectionErrorComposer(400));
            return;
        }

        ForumAccess access = ForumAccess.of(guild, this.client.getHabbo());

        ForumThread thread = ForumThread.getById(threadId);

        // IDOR fix: when posting a REPLY (threadId != 0), the thread must
        // belong to `guild`. Otherwise a permissive guild's member could
        // post into any thread of any other guild.
        if (threadId != 0 && (thread == null || thread.getGuildId() != guildId)) {
            this.client.sendResponse(new ConnectionErrorComposer(404));
            return;
        }

        if (threadId == 0) {
            if (!access.postThreads) {
                this.client.sendResponse(new ConnectionErrorComposer(403));
                return;
            }


            thread = ForumThread.create(guild, this.client.getHabbo(), subject, message);

            if (thread == null) {
                this.client.sendResponse(new ConnectionErrorComposer(500));
                return;
            }

            this.client.getHabbo().getHabboStats().forumPostsCount += 1;
            thread.setPostsCount(thread.getPostsCount() + 1);
            this.client.sendResponse(new GuildForumThreadMessagesComposer(thread));
            return;
        }

        if (thread == null) {
            this.client.sendResponse(new ConnectionErrorComposer(404));
            return;
        }

        // Fix audit: niente risposte su thread bloccati o nascosti (salvo staff).
        if ((thread.isLocked() || thread.getState().isHidden()) && !access.staff) {
            this.client.sendResponse(new ConnectionErrorComposer(403));
            return;
        }

        if (!access.postMessages) {
            this.client.sendResponse(new ConnectionErrorComposer(403));
            return;
        }

        ForumThreadComment comment = ForumThreadComment.create(thread, this.client.getHabbo(), message);

        if (comment != null) {
            thread.addComment(comment);
            thread.setUpdatedAt(Emulator.getIntUnixTimestamp());
            this.client.getHabbo().getHabboStats().forumPostsCount += 1;
            thread.setPostsCount(thread.getPostsCount() + 1);
            this.client.sendResponse(new GuildForumAddCommentComposer(comment));
        } else {
            this.client.sendResponse(new ConnectionErrorComposer(500));
        }
    }
}