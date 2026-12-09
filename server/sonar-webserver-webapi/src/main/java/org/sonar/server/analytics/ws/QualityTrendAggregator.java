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

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParseException;
import com.google.gson.JsonParser;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.LongStream;
import java.util.stream.Stream;
import javax.annotation.CheckForNull;
import javax.annotation.Nullable;
import org.apache.ibatis.session.ResultContext;
import org.apache.ibatis.session.ResultHandler;
import org.sonar.api.rule.Severity;
import org.sonar.db.measure.MainBranchMeasureHistoryDto;

import static org.sonar.api.measures.CoreMetrics.ACCEPTED_ISSUES_KEY;
import static org.sonar.api.measures.CoreMetrics.ALERT_STATUS_KEY;
import static org.sonar.api.measures.CoreMetrics.BLOCKER_VIOLATIONS_KEY;
import static org.sonar.api.measures.CoreMetrics.BUGS_KEY;
import static org.sonar.api.measures.CoreMetrics.CODE_SMELLS_KEY;
import static org.sonar.api.measures.CoreMetrics.CRITICAL_VIOLATIONS_KEY;
import static org.sonar.api.measures.CoreMetrics.FALSE_POSITIVE_ISSUES_KEY;
import static org.sonar.api.measures.CoreMetrics.INFO_VIOLATIONS_KEY;
import static org.sonar.api.measures.CoreMetrics.MAJOR_VIOLATIONS_KEY;
import static org.sonar.api.measures.CoreMetrics.MINOR_VIOLATIONS_KEY;
import static org.sonar.api.measures.CoreMetrics.RELIABILITY_REMEDIATION_EFFORT_KEY;
import static org.sonar.api.measures.CoreMetrics.SECURITY_HOTSPOTS_KEY;
import static org.sonar.api.measures.CoreMetrics.SECURITY_REMEDIATION_EFFORT_KEY;
import static org.sonar.api.measures.CoreMetrics.TECHNICAL_DEBT_KEY;
import static org.sonar.api.measures.CoreMetrics.VIOLATIONS_KEY;
import static org.sonar.api.measures.CoreMetrics.VULNERABILITIES_KEY;

/**
 * Replays the main branch analyses of an organization, oldest first, and records at the end of every bucket the state
 * each project was in at that time: its latest quality gate status, issue counts and remediation effort.
 */
class QualityTrendAggregator implements ResultHandler<MainBranchMeasureHistoryDto> {

  /** Unresolved issues by severity, from blocker to info, as {@link Point#bySeverity()} lists them. */
  static final List<String> SEVERITY_METRIC_KEYS = List.of(BLOCKER_VIOLATIONS_KEY, CRITICAL_VIOLATIONS_KEY, MAJOR_VIOLATIONS_KEY,
    MINOR_VIOLATIONS_KEY, INFO_VIOLATIONS_KEY);
  static final List<String> SEVERITIES = List.of(Severity.BLOCKER, Severity.CRITICAL, Severity.MAJOR, Severity.MINOR, Severity.INFO);
  /** Unresolved issues and hotspots to review by type, as {@link Point#byType()} lists them. */
  static final List<String> TYPE_METRIC_KEYS = List.of(BUGS_KEY, VULNERABILITIES_KEY, CODE_SMELLS_KEY, SECURITY_HOTSPOTS_KEY);
  static final List<String> TYPES = List.of("BUG", "VULNERABILITY", "CODE_SMELL", "SECURITY_HOTSPOT");

  /** Deprecated in the plugin API in favor of per-quality metrics without a severity breakdown, so referred to by its key. */
  static final String SECURITY_ISSUES_KEY = "security_issues";
  /**
   * Severities of the issues with a security impact, most severe first, as {@link Point#securityBySeverity()} lists them. They
   * come from the {@code security_issues} measure, which analyses store since 10.6: earlier analyses have no breakdown.
   */
  static final List<String> SECURITY_SEVERITIES = List.of("BLOCKER", "HIGH", "MEDIUM", "LOW", "INFO");
  /** A project has a secure posture while it has no open security issue of these severities. */
  static final int SECURE_POSTURE_SEVERITIES = 2;

  static final List<String> METRIC_KEYS = Stream.of(
    List.of(ALERT_STATUS_KEY, VIOLATIONS_KEY, TECHNICAL_DEBT_KEY, RELIABILITY_REMEDIATION_EFFORT_KEY, SECURITY_REMEDIATION_EFFORT_KEY,
      ACCEPTED_ISSUES_KEY, FALSE_POSITIVE_ISSUES_KEY, SECURITY_ISSUES_KEY),
    SEVERITY_METRIC_KEYS, TYPE_METRIC_KEYS).flatMap(List::stream).distinct().toList();

  /** How far before the period analyses are read, so projects analyzed rarely still have a state at its start. */
  static final long LOOKBACK_MS = 365L * 24 * 60 * 60 * 1000;

  private final List<Long> bucketEnds;
  private final List<Point> points = new ArrayList<>();
  private final Map<String, ProjectState> states = new HashMap<>();

  QualityTrendAggregator(AnalyticsPeriod period) {
    this.bucketEnds = period.bucketEndsMs();
  }

  @Override
  public void handleResult(ResultContext<? extends MainBranchMeasureHistoryDto> context) {
    add(context.getResultObject());
  }

  /** Measures must come in analysis date order. */
  void add(MainBranchMeasureHistoryDto measure) {
    while (points.size() < bucketEnds.size() && measure.getAnalysisDate() >= bucketEnds.get(points.size())) {
      points.add(snapshot());
    }
    if (points.size() == bucketEnds.size()) {
      return;
    }
    ProjectState state = states.computeIfAbsent(measure.getProjectUuid(), k -> new ProjectState());
    long value = longOf(measure.getValue());
    switch (measure.getMetricKey()) {
      case ALERT_STATUS_KEY -> state.qualityGate = measure.getTextValue();
      case VIOLATIONS_KEY -> state.issues = value;
      case ACCEPTED_ISSUES_KEY -> state.accepted = value;
      case FALSE_POSITIVE_ISSUES_KEY -> state.falsePositives = value;
      case TECHNICAL_DEBT_KEY -> state.maintainabilityEffort = value;
      case RELIABILITY_REMEDIATION_EFFORT_KEY -> state.reliabilityEffort = value;
      case SECURITY_REMEDIATION_EFFORT_KEY -> state.securityEffort = value;
      case SECURITY_ISSUES_KEY -> state.securityBySeverity = parseSecurityIssues(measure.getTextValue());
      default -> state.setCount(measure.getMetricKey(), value);
    }
  }

  private static long longOf(@Nullable Double value) {
    return value == null ? 0 : value.longValue();
  }

  /**
   * Open security issues by severity from a {@code security_issues} measure, e.g. {@code {"total":3,"HIGH":1,"LOW":2}}; a
   * severity it does not list has none. Null when the measure cannot be read, so the project counts as without a breakdown.
   */
  @CheckForNull
  static long[] parseSecurityIssues(@CheckForNull String json) {
    if (json == null || json.isBlank()) {
      return null;
    }
    try {
      JsonElement parsed = JsonParser.parseString(json);
      if (!parsed.isJsonObject()) {
        return null;
      }
      JsonObject counts = parsed.getAsJsonObject();
      long[] bySeverity = new long[SECURITY_SEVERITIES.size()];
      for (int i = 0; i < bySeverity.length; i++) {
        JsonElement count = counts.get(SECURITY_SEVERITIES.get(i));
        bySeverity[i] = count == null || !count.isJsonPrimitive() ? 0 : Math.max(0, count.getAsLong());
      }
      return bySeverity;
    } catch (JsonParseException | NumberFormatException | UnsupportedOperationException e) {
      return null;
    }
  }

  /** One point per bucket, once every measure has been added. */
  List<Point> points() {
    while (points.size() < bucketEnds.size()) {
      points.add(snapshot());
    }
    return points;
  }

  private Point snapshot() {
    Totals totals = new Totals();
    states.values().forEach(totals::add);
    return totals.toPoint(states.size());
  }

  /** The sums of every project's state at the end of a bucket. */
  private static class Totals {
    private int passed;
    private int failed;
    private long issues;
    private long accepted;
    private long falsePositives;
    private long effort;
    private final long[] bySeverity = new long[SEVERITY_METRIC_KEYS.size()];
    private final long[] byType = new long[TYPE_METRIC_KEYS.size()];
    private final long[] securityBySeverity = new long[SECURITY_SEVERITIES.size()];
    private int securityProjects;
    private int secureProjects;

    void add(ProjectState state) {
      addSecurity(state.securityBySeverity);
      if ("OK".equals(state.qualityGate)) {
        passed++;
      } else if ("ERROR".equals(state.qualityGate)) {
        failed++;
      }
      issues += state.issues;
      accepted += state.accepted;
      falsePositives += state.falsePositives;
      effort += state.maintainabilityEffort + state.reliabilityEffort + state.securityEffort;
      addAll(bySeverity, state.bySeverity);
      addAll(byType, state.byType);
    }

    private void addSecurity(@Nullable long[] projectSecurity) {
      if (projectSecurity == null) {
        return;
      }
      securityProjects++;
      addAll(securityBySeverity, projectSecurity);
      long severe = LongStream.of(projectSecurity).limit(SECURE_POSTURE_SEVERITIES).sum();
      if (severe == 0) {
        secureProjects++;
      }
    }

    private static void addAll(long[] sums, long[] values) {
      for (int i = 0; i < sums.length; i++) {
        sums[i] += values[i];
      }
    }

    Point toPoint(int projects) {
      return new Point(projects, passed, failed, issues, effort, accepted, falsePositives, boxed(bySeverity), boxed(byType),
        boxed(securityBySeverity), securityProjects, secureProjects);
    }

    private static List<Long> boxed(long[] values) {
      return LongStream.of(values).boxed().toList();
    }
  }

  /**
   * @param remediationEffortMinutes time to fix every open issue, as the analysis estimates it
   * @param bySeverity open issues by severity, in the order of {@link #SEVERITIES}
   * @param byType open issues and hotspots to review by type, in the order of {@link #TYPES}
   * @param securityBySeverity open issues with a security impact by severity, in the order of {@link #SECURITY_SEVERITIES}, of the
   *   {@code securityProjects} that have the breakdown
   * @param securityProjects projects whose latest analysis has the security breakdown
   * @param secureProjects those of them with no open Blocker or High security issue
   */
  record Point(int projects, int passed, int failed, long openIssues, long remediationEffortMinutes, long acceptedIssues,
    long falsePositiveIssues, List<Long> bySeverity, List<Long> byType, List<Long> securityBySeverity, int securityProjects,
    int secureProjects) {

    long vulnerabilities() {
      return byType.get(TYPES.indexOf("VULNERABILITY"));
    }

    long blockerIssues() {
      return bySeverity.get(0);
    }
  }

  private static class ProjectState {
    private String qualityGate;
    private long issues;
    private long accepted;
    private long falsePositives;
    private final long[] bySeverity = new long[SEVERITY_METRIC_KEYS.size()];
    private final long[] byType = new long[TYPE_METRIC_KEYS.size()];
    private long maintainabilityEffort;
    private long reliabilityEffort;
    private long securityEffort;
    /** Null until an analysis of the project has the breakdown. */
    private long[] securityBySeverity;

    /** A count by severity or by type, whichever the metric is. */
    void setCount(String metricKey, long count) {
      int severity = SEVERITY_METRIC_KEYS.indexOf(metricKey);
      if (severity >= 0) {
        bySeverity[severity] = count;
      }
      int type = TYPE_METRIC_KEYS.indexOf(metricKey);
      if (type >= 0) {
        byType[type] = count;
      }
    }
  }
}
