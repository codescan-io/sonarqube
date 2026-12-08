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
package org.sonar.db.rule;

/**
 * System tags that change how the issues of a rule are treated by the measure computation.
 */
public final class RuleTags {

  /**
   * Issues of a rule carrying this system tag are inventory findings: they stay visible in the issue list but are not
   * counted in any issue-count measure (violations, new_violations and the groups derived from the same rows), on both
   * the analysis path and the live re-count path. Only a system tag counts: an organization's own rule tag with the same
   * name does not exempt the rule.
   */
  public static final String PQC_INVENTORY = "pqc-inventory";

  private RuleTags() {
    // constants only
  }
}
