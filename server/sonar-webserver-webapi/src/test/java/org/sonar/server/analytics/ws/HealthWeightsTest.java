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
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class HealthWeightsTest {

  @Test
  void defaults_add_up_to_the_total() {
    assertThat(HealthWeights.validate(HealthWeights.DEFAULTS)).isNull();
    assertThat(HealthWeights.DEFAULTS.values().stream().mapToInt(Integer::intValue).sum()).isEqualTo(HealthWeights.TOTAL);
  }

  @Test
  void format_then_parse_gives_the_same_weights() {
    Map<String, Integer> weights = weights(50, 20, 10, 10, 10);

    String value = HealthWeights.format(weights);

    assertThat(value).isEqualTo("qualityGates=50,security=20,velocity=10,reliability=10,freshness=10");
    assertThat(HealthWeights.parse(value)).isEqualTo(weights);
  }

  @Test
  void validate_rejects_a_total_other_than_100() {
    assertThat(HealthWeights.validate(weights(50, 20, 10, 10, 5))).isEqualTo("The weights must add up to 100, not 95");
  }

  @Test
  void validate_rejects_a_missing_or_out_of_range_weight() {
    Map<String, Integer> missing = weights(50, 20, 10, 10, 10);
    missing.remove("freshness");
    assertThat(HealthWeights.validate(missing)).isEqualTo("'freshness' must be a whole number between 0 and 100");
    assertThat(HealthWeights.validate(weights(-10, 50, 20, 20, 20))).isEqualTo("'qualityGates' must be a whole number between 0 and 100");
    assertThat(HealthWeights.validate(weights(101, 0, 0, 0, 0))).isEqualTo("'qualityGates' must be a whole number between 0 and 100");
  }

  @Test
  void parse_returns_null_for_a_value_that_is_not_a_valid_set() {
    assertThat(HealthWeights.parse("garbage")).isNull();
    assertThat(HealthWeights.parse("qualityGates=abc,security=25,velocity=15,reliability=15,freshness=15")).isNull();
    assertThat(HealthWeights.parse("qualityGates=10,security=25,velocity=15,reliability=15,freshness=15")).isNull();
  }

  private static Map<String, Integer> weights(int qualityGates, int security, int velocity, int reliability, int freshness) {
    Map<String, Integer> weights = new LinkedHashMap<>();
    weights.put("qualityGates", qualityGates);
    weights.put("security", security);
    weights.put("velocity", velocity);
    weights.put("reliability", reliability);
    weights.put("freshness", freshness);
    return weights;
  }
}
