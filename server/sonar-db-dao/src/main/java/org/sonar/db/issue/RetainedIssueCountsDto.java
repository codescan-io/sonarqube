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

/** Retained issues of a branch: how many, and how many of them a user marked as Fixed; or what a project delete dropped. */
public class RetainedIssueCountsDto {

  private String branchUuid;
  private long issues;
  private long fixedByUser;
  private int branches;

  public String getBranchUuid() {
    return branchUuid;
  }

  public RetainedIssueCountsDto setBranchUuid(String branchUuid) {
    this.branchUuid = branchUuid;
    return this;
  }

  public long getIssues() {
    return issues;
  }

  public RetainedIssueCountsDto setIssues(long issues) {
    this.issues = issues;
    return this;
  }

  public long getFixedByUser() {
    return fixedByUser;
  }

  public RetainedIssueCountsDto setFixedByUser(long fixedByUser) {
    this.fixedByUser = fixedByUser;
    return this;
  }

  public int getBranches() {
    return branches;
  }

  public RetainedIssueCountsDto setBranches(int branches) {
    this.branches = branches;
    return this;
  }
}
