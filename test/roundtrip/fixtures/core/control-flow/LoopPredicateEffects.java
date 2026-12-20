public class LoopPredicateEffects {

  int calls;

  int next() {
    if (calls > 12) throw new AssertionError();
    return calls++;
  }

  int collect(int limit) {
    int value;
    int sum = 0;
    while ((value = next()) < limit) {
      if (value == 2) continue;
      sum += value;
    }
    return sum + value;
  }

  boolean accept(int code) {
    System.out.println(code);
    return code == 6;
  }

  void select() {
    int value;
    while (((value = next()) & 4) == 0) {
      int code = (value & 1) != 0 ? 4 : value < 2 ? 2 : 6;
      if (accept(code)) break;
    }
    System.out.println(calls);
  }

  String join(int n) {
    StringBuilder out = new StringBuilder();
    for (;;) {
      int x = next();
      out.append(x % 2 == 0 ? x : -x);
      if (x >= n) return out.toString();
      out.append(',');
    }
  }

  int chunks(int remaining) {
    int total = 0;
    do {
      int step = (next() & 1) + 1;
      if (step < 2) {
        int extra = remaining > 2 ? 2 : 1;
        step = extra;
      }
      System.out.println(step);
      total += step;
      remaining -= step;
    } while (remaining > 0);
    return total;
  }

  void split(int left, int right) {
    for (;;) {
      int step;
      if (left >= right) {
        if (left <= 1) break;
        step = left / 2;
        left -= step;
      } else {
        if (right <= 1) break;
        step = right / 2;
        right -= step;
      }
      System.out.println(next() + ":" + step);
    }
  }

  void countdown(int start) {
    for (int i = start; i >= 0; i--) {
      if ((next() & 1) == 0) System.out.println(i);
    }
  }

  int drain(int left, int right) {
    int sum = 0;
    outer: for (;;) {
      int run = 0;
      do {
        assert left > 0 && right > 0;
        if (left >= right) {
          sum += next();
          if (--left == 0) break outer;
        } else {
          sum -= next();
          if (--right == 0) break outer;
        }
      } while (++run < 2);
      do {
        assert left > 0 && right > 0;
        next();
        if (left > right) {
          sum += next();
          if (--left == 0) break outer;
        }
        sum -= next();
        if (--right == 0) break outer;
      } while (right > 3);
    }
    System.out.println(left + ":" + right);
    return sum;
  }

  String emit(int start, int end) {
    StringBuilder out = new StringBuilder();
    while (start < end) {
      assert start >= 0;
      switch (start % 4) {
        case 2:
          out.append('b');
        case 1:
          out.append('a');
          break;
        default:
          out.append('x');
      }
      out.append(start);
      start++;
    }
    return out.toString();
  }

  public static void main(String[] args) {
    System.out.println(new LoopPredicateEffects().collect(6));
    System.out.println(new LoopPredicateEffects().collect(0));
    new LoopPredicateEffects().select();
    System.out.println(new LoopPredicateEffects().join(4));
    System.out.println(new LoopPredicateEffects().chunks(7));
    new LoopPredicateEffects().split(5, 6);
    new LoopPredicateEffects().countdown(6);
    System.out.println(new LoopPredicateEffects().drain(1, 1));
    System.out.println(new LoopPredicateEffects().drain(4, 6));
    System.out.println(new LoopPredicateEffects().drain(6, 3));
    System.out.println(new LoopPredicateEffects().emit(0, 8));
  }
}
