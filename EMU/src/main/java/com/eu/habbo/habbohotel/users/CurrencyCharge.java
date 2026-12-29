package com.eu.habbo.habbohotel.users;

/** Quanto è stato davvero scalato da {@link Habbo#charge}: serve a rimborsare la stessa cifra. */
public record CurrencyCharge(int credits, int pointsType, int points) {
}
