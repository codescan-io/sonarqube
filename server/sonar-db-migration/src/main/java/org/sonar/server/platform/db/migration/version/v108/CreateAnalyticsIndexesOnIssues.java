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
package org.sonar.server.platform.db.migration.version.v108;

import java.sql.Connection;
import java.sql.SQLException;
import java.util.List;
import org.sonar.db.Database;
import org.sonar.db.DatabaseUtils;
import org.sonar.server.platform.db.migration.sql.CreateIndexBuilder;
import org.sonar.server.platform.db.migration.step.DdlChange;

/**
 * Organization analytics reads the issues of every main branch of an organization, filtered by resolution, type,
 * status, creation date or close date. With the single column indexes alone, every such query reads the row of every
 * issue of the organization; these let the database go straight to the rows it needs.
 */
public class CreateAnalyticsIndexesOnIssues extends DdlChange {

  static final String TABLE_NAME = "issues";

  /** Name, then columns in order. */
  static final List<List<String>> INDEXES = List.of(
    // accepted and false positive issues, by type (exceptions, exception governance)
    List.of("issues_project_resolution", "project_uuid", "resolution", "issue_type"),
    // security hotspots to review
    List.of("issues_project_type_status", "project_uuid", "issue_type", "status"),
    // issues closed in a period (security remediation, scan comparison, custom rules)
    List.of("issues_project_close_date", "project_uuid", "issue_close_date"),
    // issues created on a branch in a period (scan comparison)
    List.of("issues_project_created_at", "project_uuid", "created_at"));

  public CreateAnalyticsIndexesOnIssues(Database db) {
    super(db);
  }

  @Override
  public void execute(Context context) throws SQLException {
    try (Connection connection = getDatabase().getDataSource().getConnection()) {
      for (List<String> index : INDEXES) {
        String name = index.get(0);
        if (!DatabaseUtils.indexExistsIgnoreCase(TABLE_NAME, name, connection)) {
          CreateIndexBuilder builder = new CreateIndexBuilder(getDialect())
            .setTable(TABLE_NAME)
            .setName(name)
            .setUnique(false);
          index.subList(1, index.size()).forEach(column -> builder.addColumn(column, true));
          context.execute(builder.build());
        }
      }
    }
  }
}
