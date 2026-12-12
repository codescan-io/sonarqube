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

import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ShortLivedCacheTest {

  private static final long TTL_MS = 60_000L;

  private final AtomicLong now = new AtomicLong(1_000L);
  private final AtomicInteger computations = new AtomicInteger();
  private final ShortLivedCache<String, Integer> cache = new ShortLivedCache<>(TTL_MS, 2, now::get);

  @Test
  void get_computes_once_and_reuses_the_value_until_it_expires() {
    assertThat(cache.get("a", computations::incrementAndGet)).isEqualTo(1);
    now.addAndGet(TTL_MS - 1);
    assertThat(cache.get("a", computations::incrementAndGet)).isEqualTo(1);

    now.addAndGet(1);
    assertThat(cache.get("a", computations::incrementAndGet)).isEqualTo(2);
  }

  @Test
  void reads_do_not_keep_a_value_beyond_its_ttl() {
    cache.get("a", computations::incrementAndGet);
    for (int i = 0; i < 5; i++) {
      now.addAndGet(TTL_MS / 2);
      cache.get("a", computations::incrementAndGet);
    }

    // computed at 0, then again at each expiry: 60s, 120s
    assertThat(computations.get()).isEqualTo(3);
  }

  @Test
  void refresh_computes_again_whatever_is_kept() {
    cache.get("a", computations::incrementAndGet);

    assertThat(cache.refresh("a", computations::incrementAndGet)).isEqualTo(2);
    assertThat(cache.get("a", computations::incrementAndGet)).isEqualTo(2);
  }

  @Test
  void ttl_counts_from_the_end_of_a_long_computation() {
    cache.get("a", () -> {
      now.addAndGet(2 * TTL_MS);
      return computations.incrementAndGet();
    });

    now.addAndGet(TTL_MS - 1);
    assertThat(cache.get("a", computations::incrementAndGet)).isEqualTo(1);
  }

  @Test
  void a_failed_computation_is_not_kept() {
    assertThatThrownBy(() -> cache.get("a", () -> {
      throw new IllegalArgumentException("boom");
    })).isInstanceOf(IllegalArgumentException.class).hasMessage("boom");

    assertThat(cache.get("a", computations::incrementAndGet)).isEqualTo(1);
  }

  @Test
  void a_caller_waits_for_the_computation_running_for_its_key() throws Exception {
    CountDownLatch started = new CountDownLatch(1);
    CountDownLatch release = new CountDownLatch(1);
    CompletableFuture<Integer> first = CompletableFuture.supplyAsync(() -> cache.refresh("a", () -> {
      started.countDown();
      await(release);
      return computations.incrementAndGet();
    }));
    assertThat(started.await(10, TimeUnit.SECONDS)).isTrue();

    CompletableFuture<Integer> second = CompletableFuture.supplyAsync(() -> cache.get("a", computations::incrementAndGet));
    release.countDown();

    assertThat(first.get(10, TimeUnit.SECONDS)).isEqualTo(1);
    assertThat(second.get(10, TimeUnit.SECONDS)).isEqualTo(1);
    assertThat(computations.get()).isEqualTo(1);
  }

  @Test
  void keys_are_kept_apart() {
    assertThat(cache.get("a", () -> 1)).isEqualTo(1);
    assertThat(cache.get("b", () -> 2)).isEqualTo(2);
    assertThat(cache.get("a", () -> 3)).isEqualTo(1);
  }

  @Test
  void a_full_cache_is_emptied_before_a_new_key_is_kept() {
    cache.get("a", () -> 1);
    cache.get("b", () -> 2);

    cache.get("c", () -> 3);

    assertThat(cache.get("a", () -> 4)).isEqualTo(4);
  }

  private static void await(CountDownLatch latch) {
    try {
      assertThat(latch.await(10, TimeUnit.SECONDS)).isTrue();
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      throw new IllegalStateException(e);
    }
  }
}
