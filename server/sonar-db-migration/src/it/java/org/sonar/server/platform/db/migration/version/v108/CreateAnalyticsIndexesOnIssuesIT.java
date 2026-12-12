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

import java.sql.SQLException;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.sonar.db.MigrationDbTester;
import org.sonar.server.platform.db.migration.step.DdlChange;

import static org.sonar.server.platform.db.migration.version.v108.CreateAnalyticsIndexesOnIssues.INDEXES;
import static org.sonar.server.platform.db.migration.version.v108.CreateAnalyticsIndexesOnIssues.TABLE_NAME;

class CreateAnalyticsIndexesOnIssuesIT {

  @RegisterExtension
  public final MigrationDbTester db = MigrationDbTester.createForMigrationStep(CreateAnalyticsIndexesOnIssues.class);

  private final DdlChange underTest = new CreateAnalyticsIndexesOnIssues(db.database());

  @Test
  void migration_should_create_indexes() throws SQLException {
    INDEXES.forEach(index -> db.assertIndexDoesNotExist(TABLE_NAME, index.get(0)));

    underTest.execute();

    INDEXES.forEach(this::assertIndex);
  }

  @Test
  void migration_should_be_reentrant() throws SQLException {
    INDEXES.forEach(index -> db.assertIndexDoesNotExist(TABLE_NAME, index.get(0)));

    underTest.execute();
    underTest.execute();

    INDEXES.forEach(this::assertIndex);
  }

  private void assertIndex(List<String> index) {
    List<String> columns = index.subList(1, index.size());
    db.assertIndex(TABLE_NAME, index.get(0), columns.get(0), columns.subList(1, columns.size()).toArray(String[]::new));
  }
}
