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

/**
 * What a retained Fixed issues log line records, written as the {@link RetainFixedLogFields#LOG_FIELD_EVENT} field
 * and at the start of the message, so a dashboard can count each kind. codescanng writes the same names for the events
 * it logs.
 */
public enum RetainFixedEvent {
  ENABLED("retain fixed issues turned on"),
  DISABLED("retain fixed issues turned off"),
  BY_ANALYSIS("fixed issues retained by the analysis"),
  BY_USER("issues a user marked as Fixed retained"),
  /** Retained issues a user moved out of Fixed. */
  REOPENED_BY_USER("retained issues reopened by a user"),
  /** Retained issues an analysis moved out of Fixed. */
  REOPENED_BY_ANALYSIS("retained issues reopened by the analysis"),
  /** Issues closed because the analysis no longer contains their file, retained in the database without being loaded. */
  FILES_REMOVED("issues of removed files retained"),
  BRANCH_DELETED("retained issues kept from a deleted branch"),
  DOWNLOAD("retained issues of a deleted branch downloaded"),
  /** The project's retained issues and branches dropped with it, as when its organization is deleted. */
  PROJECT_DELETED("retained issues of a deleted project dropped");

  private final String description;

  RetainFixedEvent(String description) {
    this.description = description;
  }

  /** The name written to the logs, such as {@code RETAIN_FIXED_BY_ANALYSIS}. */
  public String value() {
    return "RETAIN_FIXED_" + name();
  }

  public String description() {
    return description;
  }
}
