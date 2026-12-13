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

/** The unresolved issues with a security impact of one severity: how many, how many are past their SLA, and the oldest creation date. */
public class SecurityOpenIssuesCountDto {
  // set by reflection by MyBatis
  private String severity;
  private long count;
  private long pastSla;
  private long oldestCreatedAt;

  public String getSeverity() {
    return severity;
  }

  public long getCount() {
    return count;
  }

  public long getPastSla() {
    return pastSla;
  }

  public long getOldestCreatedAt() {
    return oldestCreatedAt;
  }

  public SecurityOpenIssuesCountDto setSeverity(String severity) {
    this.severity = severity;
    return this;
  }

  public SecurityOpenIssuesCountDto setCount(long count) {
    this.count = count;
    return this;
  }

  public SecurityOpenIssuesCountDto setPastSla(long pastSla) {
    this.pastSla = pastSla;
    return this;
  }

  public SecurityOpenIssuesCountDto setOldestCreatedAt(long oldestCreatedAt) {
    this.oldestCreatedAt = oldestCreatedAt;
    return this;
  }
}
