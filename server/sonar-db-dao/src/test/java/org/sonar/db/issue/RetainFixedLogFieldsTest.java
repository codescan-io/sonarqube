/*
 * SonarQube
 * Copyright (C) 2009-2024 SonarSource SA
 * mailto:info AT sonarsource DOT com
 *
 * This program is free software; you can redistribute it and/or
 * modify it under the terms of the GNU Lesser General Public
 * License as published by the Free Software Foundation; either
 * version 3 of the License, or (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 * Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public License
 * along with this program; if not, write to the Free Software Foundation,
 * Inc., 51 Franklin Street, Fifth Floor, Boston, MA  02110-1301, USA.
 */
package org.sonar.db.issue;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import java.util.Map;
import java.util.stream.Collectors;
import javax.annotation.Nullable;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.sonar.db.component.BranchType;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.entry;

class RetainFixedLogFieldsTest {

  private final Logger logger = (Logger) LoggerFactory.getLogger(RetainFixedLogFields.class);
  private final ListAppender<ILoggingEvent> appender = new ListAppender<>();

  @BeforeEach
  void attach() {
    appender.start();
    logger.addAppender(appender);
  }

  @AfterEach
  void detach() {
    logger.detachAppender(appender);
  }

  /** The message and the fields carry the same values, so a dashboard reads either. */
  @Test
  void log_writesTheValuesInTheMessageAndAsFields() {
    RetainFixedLogFields.of(RetainFixedEvent.REOPENED, branch()).by(true).user("user-1").setting(false).issues(3).log();

    assertThat(appender.list).singleElement().satisfies(event -> {
      assertThat(event.getFormattedMessage()).isEqualTo("RETAIN_FIXED_REOPENED: retained issues reopened, organization=acme, "
        + "project=project-1, branch=branch-1, branchType=PULL_REQUEST, by=user, user=user-1, setting=off, issues=3");
      // other code may leave its own fields on the thread, such as a task's uuid: check only ours
      assertThat(retainFixedFields(event.getMDCPropertyMap())).containsOnly(
        entry("retainFixed.event", "RETAIN_FIXED_REOPENED"),
        entry("retainFixed.organization", "acme"),
        entry("retainFixed.project", "project-1"),
        entry("retainFixed.branch", "branch-1"),
        entry("retainFixed.branchType", "PULL_REQUEST"),
        entry("retainFixed.by", "user"),
        entry("retainFixed.user", "user-1"),
        entry("retainFixed.setting", "off"),
        entry("retainFixed.issues", "3"));
    });
    assertThat(retainFixedFields(MDC.getCopyOfContextMap())).as("the fields are removed once the line is written").isEmpty();
  }

  private static Map<String, String> retainFixedFields(@Nullable Map<String, String> mdc) {
    return mdc == null ? Map.of() : mdc.entrySet().stream()
      .filter(field -> field.getKey().startsWith("retainFixed."))
      .collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue));
  }

  /** A field left unset, such as the user of an analysis, is neither written nor printed as null. */
  @Test
  void log_leavesOutUnsetFields() {
    RetainFixedLogFields.of(RetainFixedEvent.BY_ANALYSIS, branch()).user(null).issues(12).log();

    assertThat(appender.list).singleElement().satisfies(event -> {
      assertThat(event.getFormattedMessage()).isEqualTo("RETAIN_FIXED_BY_ANALYSIS: fixed issues retained by the analysis, "
        + "organization=acme, project=project-1, branch=branch-1, branchType=PULL_REQUEST, issues=12");
      assertThat(event.getMDCPropertyMap()).doesNotContainKey("retainFixed.user");
    });
  }

  /** A field another part of the server left on the thread, such as a task's uuid, is kept and not removed. */
  @Test
  void log_leavesOtherFieldsOnTheThread() {
    MDC.put("ceTaskUuid", "task-1");
    try {
      RetainFixedLogFields.of(RetainFixedEvent.BY_ANALYSIS, branch()).issues(1).log();

      assertThat(appender.list).singleElement().satisfies(event -> assertThat(event.getMDCPropertyMap())
        .containsEntry("ceTaskUuid", "task-1")
        .containsEntry("retainFixed.event", "RETAIN_FIXED_BY_ANALYSIS"));
      assertThat(MDC.getCopyOfContextMap()).containsOnly(entry("ceTaskUuid", "task-1"));
    } finally {
      MDC.remove("ceTaskUuid");
    }
  }

  /** A value can neither add a field to the message nor start a new line. */
  @Test
  void log_replacesWhatWouldBreakTheLine() {
    RetainFixedLogFields.of(RetainFixedEvent.ENABLED)
      .put(RetainFixedLogFields.LOG_FIELD_ORGANIZATION, "my org, issues=99\nERROR forged")
      .log();

    assertThat(appender.list).singleElement().extracting(ILoggingEvent::getFormattedMessage)
      .isEqualTo("RETAIN_FIXED_ENABLED: retain fixed issues turned on, organization=my_org__issues_99_ERROR_forged");
  }

  @Test
  void value_isTheEventNameWithItsPrefix() {
    assertThat(RetainFixedEvent.FILES_REMOVED.value()).isEqualTo("RETAIN_FIXED_FILES_REMOVED");
  }

  private static RetainBranchContextDto branch() {
    return new RetainBranchContextDto().setOrganizationKey("acme").setProjectUuid("project-1").setBranchUuid("branch-1")
      .setBranchType(BranchType.PULL_REQUEST);
  }
}
