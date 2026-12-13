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

import java.util.LinkedHashMap;
import java.util.Map;
import org.sonar.api.server.ws.Request;
import org.sonar.api.server.ws.Response;
import org.sonar.api.server.ws.WebService;
import org.sonar.api.utils.text.JsonWriter;
import org.sonar.db.DbClient;
import org.sonar.db.DbSession;
import org.sonar.db.organization.OrganizationDto;
import org.sonar.server.exceptions.BadRequestException;

import static org.sonar.server.analytics.ws.AnalyticsWsSupport.PARAM_ORGANIZATION;
import static org.sonar.server.exceptions.BadRequestException.checkRequest;

/**
 * Sets the organization's health weights, or with {@code reset=true} goes back to the defaults. Answers with the
 * weights now in force, as {@code health_weights} does.
 */
public class SetHealthWeightsAction implements AnalyticsWsAction {

  static final String PARAM_RESET = "reset";

  private final DbClient dbClient;
  private final AnalyticsWsSupport support;

  public SetHealthWeightsAction(DbClient dbClient, AnalyticsWsSupport support) {
    this.dbClient = dbClient;
    this.support = support;
  }

  @Override
  public void define(WebService.NewController controller) {
    WebService.NewAction action = controller.createAction("set_health_weights")
      .setDescription("Sets how much each signal counts in the organization's health score. Every weight is a whole " +
        "percentage and together they must add up to 100. With reset=true the organization goes back to the defaults.<br/>" +
        "Requires 'Administer' permission on the organization.")
      .setSince("10.8")
      .setPost(true)
      .setInternal(true)
      .setHandler(this);
    AnalyticsWsSupport.defineOrganizationParam(action);
    action.createParam(PARAM_RESET)
      .setDescription("Go back to the default weights; the weight parameters are then ignored.")
      .setBooleanPossibleValues()
      .setDefaultValue(false);
    for (String signal : HealthWeights.SIGNALS) {
      action.createParam(signal)
        .setDescription("Weight of '" + signal + "', in percent. Required unless reset=true.")
        .setExampleValue(HealthWeights.DEFAULTS.get(signal));
    }
  }

  @Override
  public void handle(Request request, Response response) throws Exception {
    try (DbSession dbSession = dbClient.openSession(false)) {
      OrganizationDto organization = support.checkCanViewAnalytics(dbSession, request.mandatoryParam(PARAM_ORGANIZATION));
      Map<String, Integer> custom = null;
      if (request.mandatoryParamAsBoolean(PARAM_RESET)) {
        HealthWeights.delete(dbClient, dbSession, organization);
      } else {
        Map<String, Integer> weights = readWeights(request);
        String error = HealthWeights.validate(weights);
        checkRequest(error == null, error);
        HealthWeights.save(dbClient, dbSession, organization, weights);
        custom = weights;
      }
      dbSession.commit();
      try (JsonWriter json = response.newJsonWriter()) {
        HealthWeights.write(json, custom);
      }
    }
  }

  private static Map<String, Integer> readWeights(Request request) {
    Map<String, Integer> weights = new LinkedHashMap<>();
    for (String signal : HealthWeights.SIGNALS) {
      String value = request.param(signal);
      if (value == null) {
        throw BadRequestException.create(String.format("The '%s' parameter is missing", signal));
      }
      try {
        weights.put(signal, Integer.parseInt(value.trim()));
      } catch (NumberFormatException e) {
        throw BadRequestException.create(String.format("'%s' must be a whole number between 0 and %d", signal, HealthWeights.TOTAL));
      }
    }
    return weights;
  }
}
