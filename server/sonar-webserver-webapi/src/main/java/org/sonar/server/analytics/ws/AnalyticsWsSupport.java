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
package org.sonar.server.analytics.ws;

import javax.annotation.CheckForNull;
import org.sonar.api.server.ws.Request;
import org.sonar.api.server.ws.WebService;
import org.sonar.db.DbClient;
import org.sonar.db.DbSession;
import org.sonar.db.organization.OrganizationDto;
import org.sonar.db.property.PropertyDto;
import org.sonar.server.exceptions.ForbiddenException;
import org.sonar.server.exceptions.NotFoundException;
import org.sonar.server.user.UserSession;

import static org.sonar.db.permission.OrganizationPermission.ADMINISTER;

/**
 * Analytics has the same audience as the organization Administration tab: organization administrators,
 * and root users through {@link UserSession#checkPermission}.
 *
 * <p>The whole feature sits behind the global setting {@value #FEATURE_FLAG_PROPERTY}. Global settings can only be
 * changed by a system administrator, so only a Super Admin can turn it on. It is off unless the value is exactly
 * {@code true}: while it is off every analytics web service answers 404, for every user, root included.
 */
public class AnalyticsWsSupport {

  public static final String FEATURE_FLAG_PROPERTY = "codescan.cloud.analytics.enabled";

  static final String PARAM_ORGANIZATION = "organization";
  static final String PARAM_PROJECT = "project";

  private final DbClient dbClient;
  private final UserSession userSession;

  public AnalyticsWsSupport(DbClient dbClient, UserSession userSession) {
    this.dbClient = dbClient;
    this.userSession = userSession;
  }

  static void defineOrganizationParam(WebService.NewAction action) {
    action.createParam(PARAM_ORGANIZATION)
      .setDescription("Organization key")
      .setRequired(true)
      .setExampleValue("my-org");
  }

  /** The optional key of a project of the organization, to narrow every figure of the action down to that project. */
  static void defineProjectParam(WebService.NewAction action, String description) {
    action.createParam(PARAM_PROJECT)
      .setDescription(description)
      .setExampleValue("my-project");
  }

  /**
   * The uuid of the project given by {@link #PARAM_PROJECT}, null when the parameter is not set. A project that does not exist
   * or that is not of the organization is not found.
   */
  @CheckForNull
  String checkProjectUuid(DbSession dbSession, OrganizationDto organization, Request request) {
    String projectKey = request.param(PARAM_PROJECT);
    return projectKey == null ? null
      : AnalyticsIssues.checkProjectOfOrganization(dbClient, dbSession, organization, projectKey).getUuid();
  }

  OrganizationDto checkCanViewAnalytics(DbSession dbSession, String organizationKey) {
    userSession.checkLoggedIn();
    if (!isAnalyticsEnabled(dbSession)) {
      throw new NotFoundException("Analytics is not enabled");
    }
    // An unknown organization answers like one the user may not see, so the answer does not tell which keys exist.
    OrganizationDto organization = dbClient.organizationDao().selectByKey(dbSession, organizationKey)
      .orElseThrow(() -> new ForbiddenException("Insufficient privileges"));
    userSession.checkPermission(ADMINISTER, organization);
    return organization;
  }

  /** Read on every request, so turning the flag on or off takes effect at once, with no restart. */
  private boolean isAnalyticsEnabled(DbSession dbSession) {
    PropertyDto flag = dbClient.propertiesDao().selectGlobalProperty(dbSession, FEATURE_FLAG_PROPERTY);
    return flag != null && "true".equals(flag.getValue());
  }
}
