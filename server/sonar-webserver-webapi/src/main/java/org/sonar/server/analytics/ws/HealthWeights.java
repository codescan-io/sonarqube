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
import java.util.List;
import java.util.Map;
import java.util.Optional;
import javax.annotation.CheckForNull;
import javax.annotation.Nullable;
import org.sonar.api.utils.text.JsonWriter;
import org.sonar.db.DbClient;
import org.sonar.db.DbSession;
import org.sonar.db.organization.OrganizationDto;
import org.sonar.db.property.PropertyDto;

/**
 * How much each signal counts in an organization's health score, as whole percentages that add up to 100. An
 * organization without its own weights uses {@link #DEFAULTS}. They are stored as a property of the organization, in
 * the order of {@link #SIGNALS}, e.g. {@code qualityGates=30,security=25,velocity=15,reliability=15,freshness=15}.
 */
final class HealthWeights {

  static final String PROPERTY_KEY = "codescan.analytics.healthWeights";
  static final List<String> SIGNALS = List.of("qualityGates", "security", "velocity", "reliability", "freshness");
  static final Map<String, Integer> DEFAULTS = defaults();
  static final int TOTAL = 100;

  private HealthWeights() {
    // static helpers only
  }

  private static Map<String, Integer> defaults() {
    Map<String, Integer> weights = new LinkedHashMap<>();
    weights.put("qualityGates", 30);
    weights.put("security", 25);
    weights.put("velocity", 15);
    weights.put("reliability", 15);
    weights.put("freshness", 15);
    return Map.copyOf(weights);
  }

  /** The organization's own weights, or empty when it has none or what is stored no longer makes a valid set. */
  static Optional<Map<String, Integer>> load(DbClient dbClient, DbSession dbSession, OrganizationDto organization) {
    PropertyDto stored = dbClient.propertiesDao().selectProjectProperty(dbSession, organization.getUuid(), PROPERTY_KEY);
    return Optional.ofNullable(stored).map(PropertyDto::getValue).map(HealthWeights::parse);
  }

  static void save(DbClient dbClient, DbSession dbSession, OrganizationDto organization, Map<String, Integer> weights) {
    dbClient.propertiesDao().saveProperty(dbSession, new PropertyDto()
      .setKey(PROPERTY_KEY)
      .setEntityUuid(organization.getUuid())
      .setValue(format(weights)));
  }

  static void delete(DbClient dbClient, DbSession dbSession, OrganizationDto organization) {
    dbClient.propertiesDao().delete(dbSession, new PropertyDto().setKey(PROPERTY_KEY).setEntityUuid(organization.getUuid()),
      null, null, null, null);
  }

  /** Null unless every signal has a weight between 0 and 100 and together they make 100. */
  @CheckForNull
  static String validate(Map<String, Integer> weights) {
    int total = 0;
    for (String signal : SIGNALS) {
      Integer weight = weights.get(signal);
      if (weight == null || weight < 0 || weight > TOTAL) {
        return String.format("'%s' must be a whole number between 0 and %d", signal, TOTAL);
      }
      total += weight;
    }
    return total == TOTAL ? null : String.format("The weights must add up to %d, not %d", TOTAL, total);
  }

  static String format(Map<String, Integer> weights) {
    StringBuilder value = new StringBuilder();
    for (String signal : SIGNALS) {
      value.append(value.isEmpty() ? "" : ",").append(signal).append('=').append(weights.get(signal));
    }
    return value.toString();
  }

  @CheckForNull
  static Map<String, Integer> parse(String value) {
    Map<String, Integer> weights = new LinkedHashMap<>();
    for (String entry : value.split(",")) {
      String[] pair = entry.split("=", 2);
      if (pair.length != 2) {
        return null;
      }
      try {
        weights.put(pair[0].trim(), Integer.parseInt(pair[1].trim()));
      } catch (NumberFormatException e) {
        return null;
      }
    }
    return validate(weights) == null ? weights : null;
  }

  /** @param custom the organization's own weights, or null when it uses the defaults */
  static void write(JsonWriter json, @Nullable Map<String, Integer> custom) {
    Map<String, Integer> weights = custom == null ? DEFAULTS : custom;
    json.beginObject().prop("custom", custom != null).name("weights").beginObject();
    for (String signal : SIGNALS) {
      json.prop(signal, weights.get(signal));
    }
    json.endObject().name("defaults").beginObject();
    for (String signal : SIGNALS) {
      json.prop(signal, DEFAULTS.get(signal));
    }
    json.endObject().endObject();
  }
}
