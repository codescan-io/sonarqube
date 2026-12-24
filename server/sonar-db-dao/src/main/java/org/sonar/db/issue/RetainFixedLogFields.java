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

import java.util.LinkedHashMap;
import java.util.Map;
import javax.annotation.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;

/**
 * One usage log line for retained Fixed issues, from which a dashboard counts usage without reading the database. Each
 * value is written twice: in the message, {@code RETAIN_FIXED_<EVENT>: <description>, name=value, ...}, and as its own
 * MDC field, which the JSON log output writes as a field. Field names and event names match codescanng's, so one
 * dashboard covers both apps: keep them stable. Never carries a name a customer chose for a project or branch, nor a
 * login: projects and branches are named by uuid, users by uuid. Write it after the commit, so a rolled back change is
 * not counted. See CSN-466.
 */
public final class RetainFixedLogFields {

  public static final String EVENT = "retainFixed.event";
  public static final String ORGANIZATION = "retainFixed.organization";
  public static final String PROJECT = "retainFixed.project";
  public static final String BRANCH = "retainFixed.branch";
  public static final String BRANCH_TYPE = "retainFixed.branchType";
  public static final String USER = "retainFixed.user";
  /** {@code analysis} or {@code user}: who reopened the issues. */
  public static final String BY = "retainFixed.by";
  /** {@code on} or {@code off}: the organization's setting when the line is written. */
  public static final String SETTING = "retainFixed.setting";
  public static final String ISSUES = "retainFixed.issues";
  public static final String FIXED_BY_USER = "retainFixed.fixedByUser";
  public static final String FIXED_BY_ANALYSIS = "retainFixed.fixedByAnalysis";

  private static final Logger LOG = LoggerFactory.getLogger(RetainFixedLogFields.class);
  private static final String PREFIX = "retainFixed.";

  private final RetainFixedEvent event;
  private final Map<String, String> fields = new LinkedHashMap<>();

  private RetainFixedLogFields(RetainFixedEvent event) {
    this.event = event;
  }

  public static RetainFixedLogFields of(RetainFixedEvent event) {
    return new RetainFixedLogFields(event);
  }

  /** The organization, project and branch of {@code branch}. */
  public static RetainFixedLogFields of(RetainFixedEvent event, RetainBranchContextDto branch) {
    return of(event)
      .put(ORGANIZATION, branch.getOrganizationKey())
      .put(PROJECT, branch.getProjectUuid())
      .put(BRANCH, branch.getBranchUuid())
      .put(BRANCH_TYPE, branch.getBranchType() == null ? null : branch.getBranchType().name());
  }

  public RetainFixedLogFields user(@Nullable String userUuid) {
    return put(USER, userUuid);
  }

  public RetainFixedLogFields by(boolean user) {
    return put(BY, user ? "user" : "analysis");
  }

  public RetainFixedLogFields setting(boolean on) {
    return put(SETTING, on ? "on" : "off");
  }

  public RetainFixedLogFields issues(long issues) {
    return put(ISSUES, Long.toString(issues));
  }

  public RetainFixedLogFields put(String field, @Nullable String value) {
    if (value != null) {
      fields.put(field, printable(value));
    }
    return this;
  }

  /** At INFO; the MDC fields are removed once the line is written. */
  public void log() {
    MDC.put(EVENT, event.value());
    fields.forEach(MDC::put);
    try {
      LOG.info("{}", message());
    } finally {
      MDC.remove(EVENT);
      fields.keySet().forEach(MDC::remove);
    }
  }

  String message() {
    StringBuilder message = new StringBuilder(event.value()).append(": ").append(event.description());
    fields.forEach((field, value) -> message.append(", ").append(field.substring(PREFIX.length())).append('=').append(value));
    return message.toString();
  }

  /** Without whitespace, control characters, commas or equals signs, so a value can neither split a field nor start a line. */
  private static String printable(String value) {
    return value.replaceAll("[\\s\\p{Cntrl},=]", "_");
  }
}
