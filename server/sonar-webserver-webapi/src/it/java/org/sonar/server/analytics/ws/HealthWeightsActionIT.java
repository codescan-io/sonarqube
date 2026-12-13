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

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.sonar.api.impl.utils.TestSystem2;
import org.sonar.api.server.ws.WebService;
import org.sonar.db.DbTester;
import org.sonar.db.organization.OrganizationDto;
import org.sonar.server.exceptions.BadRequestException;
import org.sonar.server.exceptions.ForbiddenException;
import org.sonar.server.user.UserSession;
import org.sonar.server.ws.TestRequest;
import org.sonar.server.ws.WsActionTester;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.sonar.db.permission.OrganizationPermission.ADMINISTER;
import static org.sonar.test.JsonAssert.assertJson;

class HealthWeightsActionIT {

  private static final String DEFAULT_WEIGHTS =
    "{\"qualityGates\": 30, \"security\": 25, \"velocity\": 15, \"reliability\": 15, \"freshness\": 15}";

  @RegisterExtension
  public final DbTester db = DbTester.create(new TestSystem2().setNow(1_000L));

  private final UserSession userSession = mock(UserSession.class);
  private final AnalyticsWsTesting testing = new AnalyticsWsTesting(db);
  private final AnalyticsWsSupport support = new AnalyticsWsSupport(db.getDbClient(), userSession);
  private final WsActionTester read = new WsActionTester(new HealthWeightsAction(db.getDbClient(), support));
  private final WsActionTester set = new WsActionTester(new SetHealthWeightsAction(db.getDbClient(), support));

  private OrganizationDto organization;

  @BeforeEach
  void setUp() {
    testing.enableAnalytics();
    organization = testing.insertOrganization("analytics-org");
  }

  @Test
  void definitions() {
    WebService.Action readDef = read.getDef();
    assertThat(readDef.key()).isEqualTo("health_weights");
    assertThat(readDef.isInternal()).isTrue();
    assertThat(readDef.isPost()).isFalse();
    assertThat(readDef.params()).extracting(WebService.Param::key).containsOnly("organization");

    WebService.Action setDef = set.getDef();
    assertThat(setDef.key()).isEqualTo("set_health_weights");
    assertThat(setDef.isInternal()).isTrue();
    assertThat(setDef.isPost()).isTrue();
    assertThat(setDef.params()).extracting(WebService.Param::key)
      .containsOnly("organization", "reset", "qualityGates", "security", "velocity", "reliability", "freshness");
  }

  @Test
  void defaults_while_the_organization_has_no_weights() {
    assertJson(read().execute().getInput())
      .isSimilarTo("{\"custom\": false, \"weights\": " + DEFAULT_WEIGHTS + ", \"defaults\": " + DEFAULT_WEIGHTS + "}");
  }

  @Test
  void saved_weights_are_read_back() {
    String saved = set(50, 20, 10, 10, 10).execute().getInput();

    String expected = "{\"custom\": true, \"weights\": "
      + "{\"qualityGates\": 50, \"security\": 20, \"velocity\": 10, \"reliability\": 10, \"freshness\": 10}, "
      + "\"defaults\": " + DEFAULT_WEIGHTS + "}";
    assertJson(saved).isSimilarTo(expected);
    assertJson(read().execute().getInput()).isSimilarTo(expected);
  }

  @Test
  void reset_goes_back_to_the_defaults() {
    set(50, 20, 10, 10, 10).execute();

    String reset = set.newRequest().setMethod("POST")
      .setParam("organization", organization.getKey())
      .setParam("reset", "true")
      .execute().getInput();

    assertJson(reset).isSimilarTo("{\"custom\": false, \"weights\": " + DEFAULT_WEIGHTS + "}");
    assertJson(read().execute().getInput()).isSimilarTo("{\"custom\": false, \"weights\": " + DEFAULT_WEIGHTS + "}");
  }

  @Test
  void weights_of_one_organization_do_not_apply_to_another() {
    OrganizationDto other = testing.insertOrganization("analytics-other-org");
    set(50, 20, 10, 10, 10).execute();

    String otherWeights = read.newRequest().setParam("organization", other.getKey()).execute().getInput();

    assertJson(otherWeights).isSimilarTo("{\"custom\": false, \"weights\": " + DEFAULT_WEIGHTS + "}");
  }

  @Test
  void fail_when_weights_do_not_add_up_to_100() {
    TestRequest request = set(50, 20, 10, 10, 5);

    assertThatThrownBy(request::execute)
      .isInstanceOf(BadRequestException.class)
      .hasMessage("The weights must add up to 100, not 95");
    assertJson(read().execute().getInput()).isSimilarTo("{\"custom\": false}");
  }

  @Test
  void fail_when_a_weight_is_missing() {
    TestRequest request = set.newRequest().setMethod("POST")
      .setParam("organization", organization.getKey())
      .setParam("qualityGates", "100");

    assertThatThrownBy(request::execute)
      .isInstanceOf(BadRequestException.class)
      .hasMessage("The 'security' parameter is missing");
  }

  @Test
  void fail_when_a_weight_is_not_a_number() {
    TestRequest request = set(50, 20, 10, 10, 10).setParam("velocity", "ten");

    assertThatThrownBy(request::execute)
      .isInstanceOf(BadRequestException.class)
      .hasMessage("'velocity' must be a whole number between 0 and 100");
  }

  @Test
  void fail_when_not_organization_administrator() {
    doThrow(new ForbiddenException("Insufficient privileges")).when(userSession).checkPermission(eq(ADMINISTER), any(OrganizationDto.class));
    TestRequest readRequest = read();
    TestRequest setRequest = set(50, 20, 10, 10, 10);

    assertThatThrownBy(readRequest::execute).isInstanceOf(ForbiddenException.class);
    assertThatThrownBy(setRequest::execute).isInstanceOf(ForbiddenException.class);
  }

  private TestRequest read() {
    return read.newRequest().setParam("organization", organization.getKey());
  }

  private TestRequest set(int qualityGates, int security, int velocity, int reliability, int freshness) {
    return set.newRequest().setMethod("POST")
      .setParam("organization", organization.getKey())
      .setParam("qualityGates", String.valueOf(qualityGates))
      .setParam("security", String.valueOf(security))
      .setParam("velocity", String.valueOf(velocity))
      .setParam("reliability", String.valueOf(reliability))
      .setParam("freshness", String.valueOf(freshness));
  }
}
