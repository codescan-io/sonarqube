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

import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.LongSupplier;
import java.util.function.Supplier;

/**
 * Keeps a computed value for a short time, for figures that are costly on a large organization and asked for again
 * on every page of a list, such as a summary or a total. Each server node keeps its own values; they are at most
 * {@code ttlMs} old, counted from when their computation ended, however often they are read.
 * <p>
 * A value is computed once at a time per key: callers asking for it while it is being computed wait for that
 * computation rather than starting their own.
 */
class ShortLivedCache<K, V> {

  private final long ttlMs;
  private final int maxEntries;
  private final LongSupplier clock;
  private final Map<K, Entry<V>> entries = new ConcurrentHashMap<>();

  ShortLivedCache(long ttlMs, int maxEntries, LongSupplier clock) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.clock = clock;
  }

  V get(K key, Supplier<V> compute) {
    Entry<V> entry = entries.get(key);
    if (entry != null && entry.expiresAt > clock.getAsLong()) {
      return entry.join();
    }
    return refresh(key, compute);
  }

  /** Computes the value again, whatever is kept, and keeps the new one; joins a computation of the key already running. */
  V refresh(K key, Supplier<V> compute) {
    evictIfFull();
    Entry<V> mine = new Entry<>();
    Entry<V> current = entries.compute(key, (k, existing) -> existing != null && existing.isPending() ? existing : mine);
    if (current != mine) {
      return current.join();
    }
    try {
      V value = compute.get();
      mine.complete(value, clock.getAsLong() + ttlMs);
      return value;
    } catch (RuntimeException e) {
      mine.fail(e);
      throw e;
    } finally {
      if (mine.isPending()) {
        // not kept, and those waiting for it are released, whatever stopped the computation
        mine.fail(new IllegalStateException("The value could not be computed"));
      }
      if (mine.isFailed()) {
        entries.remove(key, mine);
      }
    }
  }

  /**
   * Makes room when the cache is full: expired values go first, then every computed one. Computations still running
   * are kept, so callers asking for their key keep waiting for them rather than starting another.
   */
  private void evictIfFull() {
    if (entries.size() < maxEntries) {
      return;
    }
    long now = clock.getAsLong();
    entries.values().removeIf(e -> e.expiresAt <= now);
    if (entries.size() >= maxEntries) {
      entries.values().removeIf(e -> !e.isPending());
    }
  }

  /** A value being computed, until then never expired, or computed and kept until {@code expiresAt}. */
  private static final class Entry<V> {
    private final CompletableFuture<V> future = new CompletableFuture<>();
    private volatile long expiresAt = Long.MAX_VALUE;

    boolean isPending() {
      return !future.isDone();
    }

    boolean isFailed() {
      return future.isCompletedExceptionally();
    }

    void complete(V value, long expiresAt) {
      this.expiresAt = expiresAt;
      future.complete(value);
    }

    void fail(Throwable cause) {
      future.completeExceptionally(cause);
    }

    V join() {
      try {
        return future.join();
      } catch (CompletionException e) {
        Throwable cause = e.getCause();
        if (cause instanceof RuntimeException runtimeException) {
          throw runtimeException;
        }
        if (cause instanceof Error error) {
          throw error;
        }
        throw e;
      }
    }
  }
}
