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
package org.sonar.db.qualityprofile;

import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.sonar.api.utils.System2;
import org.sonar.core.util.Uuids;
import org.sonar.db.DbTester;
import org.sonar.db.organization.OrganizationDto;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The project search of a quality profile matches the text it is given: the SQL LIKE wildcards '%' and '_',
 * and the escape character '/', are searched for as plain characters.
 */
class QualityProfileDaoProjectSearchIT {

  private static final String APEX = "sf";

  @RegisterExtension
  private final DbTester db = DbTester.create(System2.INSTANCE);

  private final QualityProfileDao underTest = db.getDbClient().qualityProfileDao();

  private OrganizationDto organization;
  private QProfileDto profile;
  private boolean bound;

  enum Search {
    SELECTED, DESELECTED, ALL, USING_DEFAULT_IMPLICITLY
  }

  @BeforeEach
  void setUp() {
    organization = organization();
    profile = profile(organization, APEX);
    project("p1", "Team_Alpha");
    project("p2", "TeamXAlpha");
    project("p3", "Coverage 100%");
    project("p4", "Coverage 1000");
    project("p5", "src/main");
    project("p6", "src main");
  }

  @ParameterizedTest
  @EnumSource(Search.class)
  void searchesUnderscoreAsText(Search search) {
    assertThat(search(search, "m_a")).containsExactly("p1");
    assertThat(search(search, "__")).isEmpty();
  }

  @ParameterizedTest
  @EnumSource(Search.class)
  void searchesPercentAsText(Search search) {
    assertThat(search(search, "100%")).containsExactly("p3");
    assertThat(search(search, "%%")).isEmpty();
  }

  @ParameterizedTest
  @EnumSource(Search.class)
  void searchesEscapeCharacterAsText(Search search) {
    assertThat(search(search, "c/m")).containsExactly("p5");
  }

  @ParameterizedTest
  @EnumSource(Search.class)
  void stillSearchesPlainTextOnNameOrKey_ignoringCase(Search search) {
    assertThat(search(search, "alpha")).containsExactlyInAnyOrder("p1", "p2");
    assertThat(search(search, "KEY-P4")).containsExactly("p4");
    assertThat(search(search, null)).hasSize(6);
  }

  private List<String> search(Search search, String query) {
    List<ProjectQprofileAssociationDto> result = switch (search) {
      case SELECTED -> {
        bindAllProjectsOnce();
        yield underTest.selectSelectedProjects(db.getSession(), organization, profile, query);
      }
      case DESELECTED -> underTest.selectDeselectedProjects(db.getSession(), organization, profile, query);
      case ALL -> underTest.selectProjectAssociations(db.getSession(), organization, profile, query);
      case USING_DEFAULT_IMPLICITLY -> underTest.selectProjectsUsingDefaultProfileImplicitly(db.getSession(), organization, profile, query);
    };
    return result.stream().map(ProjectQprofileAssociationDto::getProjectUuid).toList();
  }

  private void bindAllProjectsOnce() {
    if (!bound) {
      List.of("p1", "p2", "p3", "p4", "p5", "p6").forEach(this::bind);
      bound = true;
    }
  }

  /** The test database keeps 'organizations' between tests, so each call creates its own organization. */
  private OrganizationDto organization() {
    String uuid = Uuids.createFast();
    db.executeInsert("organizations",
      "uuid", uuid,
      "kee", "key-" + uuid,
      "name", "name-" + uuid,
      "default_quality_gate_uuid", "qg-1",
      "new_project_private", true,
      "subscription", "FREE",
      "created_at", 1L,
      "updated_at", 1L);
    return new OrganizationDto().setUuid(uuid);
  }

  private QProfileDto profile(OrganizationDto organization, String language) {
    String rulesProfileUuid = Uuids.createFast();
    db.executeInsert("rules_profiles",
      "uuid", rulesProfileUuid,
      "name", "profile-" + rulesProfileUuid,
      "language", language,
      "is_built_in", false);
    String profileUuid = Uuids.createFast();
    db.executeInsert("org_qprofiles",
      "uuid", profileUuid,
      "organization_uuid", organization.getUuid(),
      "rules_profile_uuid", rulesProfileUuid,
      "created_at", 1L,
      "updated_at", 1L);
    return new QProfileDto().setKee(profileUuid).setOrganizationUuid(organization.getUuid()).setLanguage(language);
  }

  private void project(String uuid, String name) {
    db.executeInsert("projects",
      "uuid", uuid,
      "organization_uuid", organization.getUuid(),
      "kee", "key-" + uuid,
      "name", name,
      "qualifier", "TRK",
      "private", true,
      "updated_at", 1L,
      "creation_method", "LOCAL_API");
  }

  private void bind(String projectUuid) {
    db.executeInsert("project_qprofiles",
      "uuid", Uuids.createFast(),
      "project_uuid", projectUuid,
      "profile_key", profile.getKee());
  }
}
