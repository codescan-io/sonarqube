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
package org.sonar.server.analytics.ws;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.sonar.server.analytics.ws.AuditActionClassifier.Action;
import org.sonar.server.analytics.ws.AuditActionClassifier.Classified;

import static org.assertj.core.api.Assertions.assertThat;
import static org.sonar.db.issue.IssueAuditQuery.CATEGORY_SEVERITY;
import static org.sonar.db.issue.IssueAuditQuery.CATEGORY_STATUS;

class AuditActionClassifierTest {

  private static final List<String> ALL = List.of(CATEGORY_STATUS, CATEGORY_SEVERITY);
  /** A bulk change that accepted an issue and lowered its severity, in one changelog entry. */
  private static final String ACCEPT_AND_LOWER = "resolution=|WONTFIX,severity=MAJOR|MINOR";

  @Test
  void a_change_of_both_is_named_by_its_status_when_statuses_are_asked_for() {
    Classified classified = AuditActionClassifier.classify("diff", ACCEPT_AND_LOWER, ALL);

    assertThat(classified.action()).isEqualTo(Action.ACCEPTED);
    assertThat(classified.to()).isEqualTo("WONTFIX");
  }

  @Test
  void a_change_of_both_is_named_by_its_severity_when_only_severities_are_asked_for() {
    Classified classified = AuditActionClassifier.classify("diff", ACCEPT_AND_LOWER, List.of(CATEGORY_SEVERITY));

    assertThat(classified.action()).isEqualTo(Action.SEVERITY_CHANGED);
    assertThat(classified.from()).isEqualTo("MAJOR");
    assertThat(classified.to()).isEqualTo("MINOR");
  }

  @Test
  void a_change_of_the_severity_of_an_impact_is_a_severity_change() {
    Classified classified = AuditActionClassifier.classify("diff", "impactSeverity=SECURITY:HIGH|SECURITY:LOW", ALL);

    assertThat(classified.action()).isEqualTo(Action.SEVERITY_CHANGED);
    assertThat(classified.from()).isEqualTo("SECURITY:HIGH");
    assertThat(classified.to()).isEqualTo("SECURITY:LOW");
  }

  @Test
  void reopened_when_the_resolution_is_removed() {
    Classified classified = AuditActionClassifier.classify("diff", "resolution=FALSE-POSITIVE|", ALL);

    assertThat(classified.action()).isEqualTo(Action.REOPENED);
    assertThat(classified.from()).isEqualTo("FALSE-POSITIVE");
  }

  @Test
  void comments_and_exception_reasons_keep_their_text() {
    assertThat(AuditActionClassifier.classify("comment", "Looks fine", ALL))
      .isEqualTo(new Classified(Action.COMMENTED, null, null, "Looks fine"));
    assertThat(AuditActionClassifier.classify("exception_reason", "Legacy code", ALL))
      .isEqualTo(new Classified(Action.EXCEPTION_REASON, null, null, "Legacy code"));
  }

  @Test
  void other_fields_are_listed_by_name() {
    Classified classified = AuditActionClassifier.classify("diff", "assignee=|bob", ALL);

    assertThat(classified.action()).isEqualTo(Action.OTHER);
    assertThat(classified.text()).isEqualTo("assignee");
  }
}
