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
package org.sonar.ce.task.projectanalysis.issue;

import java.util.HashSet;
import java.util.Set;
import org.junit.Test;
import org.sonar.db.rule.RuleDto;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.sonar.db.rule.RuleTesting.newRule;

public class RuleImplTest {

  @Test
  public void getSystemTags_is_not_changed_by_later_changes_to_the_tags_of_the_dto() {
    Set<String> tagsOfDto = new HashSet<>(Set.of("first"));
    RuleDto dto = newRule().setSystemTags(tagsOfDto);
    Rule underTest = new RuleImpl(dto);

    tagsOfDto.add("second");

    assertThat(underTest.getSystemTags()).containsOnly("first");
  }

  @Test
  public void getSystemTags_cannot_be_modified() {
    Rule underTest = new RuleImpl(newRule().setSystemTags(new HashSet<>(Set.of("first"))));
    Set<String> systemTags = underTest.getSystemTags();

    assertThatThrownBy(() -> systemTags.add("second")).isInstanceOf(UnsupportedOperationException.class);
  }
}
