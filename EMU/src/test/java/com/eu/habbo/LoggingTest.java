package com.eu.habbo;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.LoggerContext;
import ch.qos.logback.core.status.Status;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotNull;

/** Con versioni di slf4j e logback incompatibili il server parte lo stesso, ma senza scrivere log. */
class LoggingTest {

    @Test
    void iLogPassanoDaLogbackConLaNostraConfigurazione() {
        LoggerContext context = assertInstanceOf(LoggerContext.class, LoggerFactory.getILoggerFactory());

        Logger root = context.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);
        for (String appender : new String[]{"Console", "AsyncFileDebug", "AsyncFileErrors", "AsyncFileErrorsSql"}) {
            assertNotNull(root.getAppender(appender), appender);
        }

        List<Status> errors = context.getStatusManager().getCopyOfStatusList().stream()
                .filter(status -> status.getEffectiveLevel() == Status.ERROR)
                .toList();
        assertEquals(List.of(), errors);
    }
}
