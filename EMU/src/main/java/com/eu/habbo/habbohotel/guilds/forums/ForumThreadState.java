package com.eu.habbo.habbohotel.guilds.forums;

public enum ForumThreadState {
    // Attenzione ai nomi: client e handler usano 10 per "nascosto" (reversibile dagli
    // amministratori del gruppo) e 20 per "eliminato da un moderatore". Le regole stanno in
    // ForumAccess.resolveModeration, i nomi restano questi per i plugin.
    OPEN(0),
    CLOSED(1),
    HIDDEN_BY_STAFF_MEMBER(10),
    HIDDEN_BY_GUILD_ADMIN(20);

    private int stateId;

    ForumThreadState(int stateId) {
        this.stateId = stateId;
    }

    public static ForumThreadState fromValue(int value) {
        for (ForumThreadState state : ForumThreadState.values()) {
            if (state.stateId == value) {
                return state;
            }
        }

        return CLOSED;
    }

    /** true quando il contenuto va mostrato solo a chi modera. */
    public boolean isHidden() {
        return this.stateId >= 10;
    }

    public int getStateId() {
        return this.stateId;
    }
}
