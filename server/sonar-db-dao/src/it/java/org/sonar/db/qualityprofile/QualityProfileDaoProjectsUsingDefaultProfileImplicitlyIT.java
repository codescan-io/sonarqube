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
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.sonar.api.utils.System2;
import org.sonar.core.util.Uuids;
import org.sonar.db.DbTester;
import org.sonar.db.organization.OrganizationDto;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.groups.Tuple.tuple;

class QualityProfileDaoProjectsUsingDefaultProfileImplicitlyIT {

  private static final String APEX = "sf";
  private static final String JAVA = "java";

  @RegisterExtension
  private final DbTester db = DbTester.create(System2.INSTANCE);

  private final QualityProfileDao underTest = db.getDbClient().qualityProfileDao();

  private OrganizationDto organization;
  private QProfileDto defaultApexProfile;

  @BeforeEach
  void setUp() {
    organization = organization();
    defaultApexProfile = profile(organization, APEX);
  }

  @Test
  void returnsProjectWithoutProfileOfTheLanguage_asAssociatedToTheDefaultProfile() {
    project(organization, "p1", "Project 1");

    List<ProjectQprofileAssociationDto> result = select(null);

    assertThat(result)
      .extracting(ProjectQprofileAssociationDto::getProjectUuid, ProjectQprofileAssociationDto::getProjectKey,
        ProjectQprofileAssociationDto::getProjectName, ProjectQprofileAssociationDto::getProfileKey, ProjectQprofileAssociationDto::isAssociated)
      .containsExactly(tuple("p1", "key-p1", "Project 1", defaultApexProfile.getKee(), true));
  }

  @Test
  void excludesProjectBoundToAnotherProfileOfTheLanguage() {
    QProfileDto otherApexProfile = profile(organization, APEX);
    project(organization, "p1", "Project 1");
    bind("p1", otherApexProfile);

    assertThat(select(null)).isEmpty();
  }

  /** Such a project is already returned as explicitly bound, so it must not be returned a second time. */
  @Test
  void excludesProjectExplicitlyBoundToTheDefaultProfile() {
    project(organization, "p1", "Project 1");
    bind("p1", defaultApexProfile);

    assertThat(select(null)).isEmpty();
  }

  @Test
  void returnsProjectBoundOnlyToAProfileOfAnotherLanguage() {
    QProfileDto javaProfile = profile(organization, JAVA);
    project(organization, "p1", "Project 1");
    bind("p1", javaProfile);

    assertThat(select(null)).extracting(ProjectQprofileAssociationDto::getProjectUuid).containsExactly("p1");
  }

  @Test
  void excludesProjectOfAnotherOrganization() {
    project(organization(), "p1", "Project 1");

    assertThat(select(null)).isEmpty();
  }

  @Test
  void ignoresBindingToAProfileOfTheLanguageFromAnotherOrganization() {
    QProfileDto apexProfileOfAnotherOrganization = profile(organization(), APEX);
    project(organization, "p1", "Project 1");
    bind("p1", apexProfileOfAnotherOrganization);

    assertThat(select(null)).extracting(ProjectQprofileAssociationDto::getProjectUuid).containsExactly("p1");
  }

  @Test
  void excludesComponentThatIsNotAProject() {
    project(organization, "app1", "Application 1", "APP");

    assertThat(select(null)).isEmpty();
  }

  @Test
  void filtersOnNameOrKey_ignoringCase() {
    project(organization, "p1", "Alpha");
    project(organization, "p2", "Beta");
    project(organization, "p3", "Gamma");

    assertThat(select("alp")).extracting(ProjectQprofileAssociationDto::getProjectUuid).containsExactly("p1");
    assertThat(select("KEY-P2")).extracting(ProjectQprofileAssociationDto::getProjectUuid).containsExactly("p2");
    assertThat(select("unknown")).isEmpty();
  }

  @Test
  void sortsByProjectName() {
    project(organization, "p1", "Charlie");
    project(organization, "p2", "Alpha");
    project(organization, "p3", "Bravo");

    assertThat(select(null)).extracting(ProjectQprofileAssociationDto::getProjectName).containsExactly("Alpha", "Bravo", "Charlie");
  }

  private List<ProjectQprofileAssociationDto> select(String query) {
    return underTest.selectProjectsUsingDefaultProfileImplicitly(db.getSession(), organization, defaultApexProfile, query);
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

  private void project(OrganizationDto organization, String uuid, String name) {
    project(organization, uuid, name, "TRK");
  }

  private void project(OrganizationDto organization, String uuid, String name, String qualifier) {
    db.executeInsert("projects",
      "uuid", uuid,
      "organization_uuid", organization.getUuid(),
      "kee", "key-" + uuid,
      "name", name,
      "qualifier", qualifier,
      "private", true,
      "updated_at", 1L,
      "creation_method", "LOCAL_API");
  }

  private void bind(String projectUuid, QProfileDto profile) {
    db.executeInsert("project_qprofiles",
      "uuid", Uuids.createFast(),
      "project_uuid", projectUuid,
      "profile_key", profile.getKee());
  }
}
