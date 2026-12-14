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
package org.sonar.server.qualityprofile.ws;

import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.junit.Before;
import org.junit.Test;
import org.sonar.api.server.ws.WebService;
import org.sonar.db.DbClient;
import org.sonar.db.DbSession;
import org.sonar.db.organization.OrganizationDto;
import org.sonar.db.permission.AuthorizationDao;
import org.sonar.db.qualityprofile.ProjectQprofileAssociationDto;
import org.sonar.db.qualityprofile.QProfileDto;
import org.sonar.db.qualityprofile.QualityProfileDao;
import org.sonar.server.user.UserSession;
import org.sonar.server.ws.TestRequest;
import org.sonar.server.ws.WsActionTester;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.sonar.server.qualityprofile.ws.ProjectsAction.PARAM_INCLUDE_DEFAULT_ASSOCIATIONS;
import static org.sonarqube.ws.client.qualityprofile.QualityProfileWsParameters.PARAM_KEY;

public class ProjectsActionIncludeDefaultAssociationsTest {

  private static final String LANGUAGE = "sf";

  private final DbClient dbClient = mock(DbClient.class);
  private final DbSession session = mock(DbSession.class);
  private final QualityProfileDao qualityProfileDao = mock(QualityProfileDao.class);
  private final AuthorizationDao authorizationDao = mock(AuthorizationDao.class);
  private final UserSession userSession = mock(UserSession.class);
  private final QProfileWsSupport wsSupport = mock(QProfileWsSupport.class);

  private final OrganizationDto organization = new OrganizationDto().setUuid("org-1");
  private final QProfileDto defaultProfile = profile("default-profile");
  private final QProfileDto otherProfile = profile("other-profile");

  private final WsActionTester ws = new WsActionTester(new ProjectsAction(dbClient, userSession, wsSupport));

  @Before
  public void setUp() {
    when(dbClient.openSession(false)).thenReturn(session);
    when(dbClient.qualityProfileDao()).thenReturn(qualityProfileDao);
    when(dbClient.authorizationDao()).thenReturn(authorizationDao);
    when(userSession.checkLoggedIn()).thenReturn(userSession);
    when(userSession.getUuid()).thenReturn("user-1");
    when(authorizationDao.keepAuthorizedEntityUuids(eq(session), anyCollection(), eq("user-1"), any()))
      .thenAnswer(invocation -> new HashSet<>(invocation.<Collection<String>>getArgument(1)));
    when(qualityProfileDao.selectByUuid(session, defaultProfile.getKee())).thenReturn(defaultProfile);
    when(qualityProfileDao.selectByUuid(session, otherProfile.getKee())).thenReturn(otherProfile);
    when(wsSupport.getOrganization(eq(session), any())).thenReturn(organization);
    when(qualityProfileDao.selectDefaultProfile(session, organization, LANGUAGE)).thenReturn(defaultProfile);
  }

  @Test
  public void parameter_isOptional_andDisabledByDefault() {
    WebService.Param param = ws.getDef().param(PARAM_INCLUDE_DEFAULT_ASSOCIATIONS);

    assertThat(param).isNotNull();
    assertThat(param.isRequired()).isFalse();
    assertThat(param.defaultValue()).isEqualTo("false");
    assertThat(param.possibleValues()).containsExactlyInAnyOrder("true", "false", "yes", "no");
    assertThat(param.since()).isEqualTo("24.12");
  }

  @Test
  public void withoutParameter_returnsOnlyExplicitlyBoundProjects_ofADefaultProfile() {
    when(qualityProfileDao.selectSelectedProjects(session, organization, defaultProfile, null)).thenReturn(List.of(project("p2", "Bravo", true)));

    String json = request(defaultProfile).execute().getInput();

    assertThat(json).contains("\"key\":\"key-p2\"").contains("\"total\":1");
    verify(qualityProfileDao, never()).selectProjectsUsingDefaultProfileImplicitly(any(), any(), any(), any());
    verify(qualityProfileDao, never()).selectDefaultProfile(any(), any(), any());
  }

  @Test
  public void withParameter_addsProjectsUsingTheDefaultProfileImplicitly_sortedByName() {
    when(qualityProfileDao.selectSelectedProjects(session, organization, defaultProfile, null)).thenReturn(List.of(project("p2", "Bravo", true)));
    when(qualityProfileDao.selectProjectsUsingDefaultProfileImplicitly(session, organization, defaultProfile, null))
      .thenReturn(List.of(project("p1", "Alpha", true)));

    String json = request(defaultProfile).setParam(PARAM_INCLUDE_DEFAULT_ASSOCIATIONS, "true").execute().getInput();

    assertThat(json).contains("\"total\":2");
    assertThat(json.indexOf("\"key\":\"key-p1\"")).isPositive().isLessThan(json.indexOf("\"key\":\"key-p2\""));
    assertThat(json).doesNotContain("\"selected\":false");
  }

  @Test
  public void withParameter_passesTheSearchQueryToTheImplicitLookup() {
    when(qualityProfileDao.selectSelectedProjects(session, organization, defaultProfile, "alp")).thenReturn(List.of());
    when(qualityProfileDao.selectProjectsUsingDefaultProfileImplicitly(session, organization, defaultProfile, "alp"))
      .thenReturn(List.of(project("p1", "Alpha", true)));

    String json = request(defaultProfile).setParam(PARAM_INCLUDE_DEFAULT_ASSOCIATIONS, "true").setParam("q", "alp").execute().getInput();

    assertThat(json).contains("\"key\":\"key-p1\"").contains("\"total\":1");
  }

  @Test
  public void withParameter_returnsOnlyImplicitProjectsTheUserCanBrowse() {
    when(qualityProfileDao.selectSelectedProjects(session, organization, defaultProfile, null)).thenReturn(List.of(project("p2", "Bravo", true)));
    when(qualityProfileDao.selectProjectsUsingDefaultProfileImplicitly(session, organization, defaultProfile, null))
      .thenReturn(List.of(project("p1", "Alpha", true), project("p3", "Charlie", true)));
    when(authorizationDao.keepAuthorizedEntityUuids(eq(session), anyCollection(), eq("user-1"), any())).thenReturn(Set.of("p2", "p3"));

    String json = request(defaultProfile).setParam(PARAM_INCLUDE_DEFAULT_ASSOCIATIONS, "true").execute().getInput();

    assertThat(json).contains("\"key\":\"key-p2\"").contains("\"key\":\"key-p3\"").contains("\"total\":2");
    assertThat(json).doesNotContain("\"key\":\"key-p1\"");
  }

  @Test
  public void withParameter_pagesOverExplicitAndImplicitProjectsTogether() {
    when(qualityProfileDao.selectSelectedProjects(session, organization, defaultProfile, null))
      .thenReturn(List.of(project("p2", "Bravo", true), project("p4", "Delta", true)));
    when(qualityProfileDao.selectProjectsUsingDefaultProfileImplicitly(session, organization, defaultProfile, null))
      .thenReturn(List.of(project("p1", "Alpha", true), project("p3", "Charlie", true)));

    String json = request(defaultProfile).setParam(PARAM_INCLUDE_DEFAULT_ASSOCIATIONS, "true").setParam("ps", "2").setParam("p", "2")
      .execute().getInput();

    assertThat(json).contains("\"pageIndex\":2").contains("\"pageSize\":2").contains("\"total\":4");
    assertThat(json.indexOf("\"key\":\"key-p3\"")).isPositive().isLessThan(json.indexOf("\"key\":\"key-p4\""));
    assertThat(json).doesNotContain("\"key\":\"key-p1\"").doesNotContain("\"key\":\"key-p2\"");
  }

  @Test
  public void withParameter_isIgnored_forAProfileThatIsNotTheDefault() {
    when(qualityProfileDao.selectSelectedProjects(session, organization, otherProfile, null)).thenReturn(List.of(project("p1", "Alpha", true)));

    String json = request(otherProfile).setParam(PARAM_INCLUDE_DEFAULT_ASSOCIATIONS, "true").execute().getInput();

    assertThat(json).contains("\"total\":1");
    verify(qualityProfileDao, never()).selectProjectsUsingDefaultProfileImplicitly(any(), any(), any(), any());
  }

  @Test
  public void withParameter_isIgnored_whenListingDeselectedProjects() {
    when(qualityProfileDao.selectDeselectedProjects(session, organization, defaultProfile, null)).thenReturn(List.of(project("p1", "Alpha", false)));

    String json = request(defaultProfile).setParam(PARAM_INCLUDE_DEFAULT_ASSOCIATIONS, "true").setParam("selected", "deselected").execute().getInput();

    assertThat(json).contains("\"key\":\"key-p1\"").contains("\"selected\":false").contains("\"total\":1");
    verify(qualityProfileDao, never()).selectProjectsUsingDefaultProfileImplicitly(any(), any(), any(), any());
  }

  @Test
  public void withParameter_isIgnored_whenListingAllProjects() {
    when(qualityProfileDao.selectProjectAssociations(session, organization, defaultProfile, null)).thenReturn(List.of(project("p1", "Alpha", false)));

    String json = request(defaultProfile).setParam(PARAM_INCLUDE_DEFAULT_ASSOCIATIONS, "true").setParam("selected", "all").execute().getInput();

    assertThat(json).contains("\"selected\":false").contains("\"total\":1");
    verify(qualityProfileDao, never()).selectProjectsUsingDefaultProfileImplicitly(any(), any(), any(), any());
  }

  private TestRequest request(QProfileDto profile) {
    return ws.newRequest().setParam(PARAM_KEY, profile.getKee());
  }

  private static QProfileDto profile(String key) {
    return new QProfileDto().setKee(key).setOrganizationUuid("org-1").setLanguage(LANGUAGE);
  }

  /** The DTO is filled by MyBatis and has no setters. */
  private static ProjectQprofileAssociationDto project(String uuid, String name, boolean associated) {
    return new ProjectQprofileAssociationDto() {
      @Override
      public String getProjectUuid() {
        return uuid;
      }

      @Override
      public String getProjectKey() {
        return "key-" + uuid;
      }

      @Override
      public String getProjectName() {
        return name;
      }

      @Override
      public boolean isAssociated() {
        return associated;
      }
    };
  }
}
