import java.util.function.IntPredicate;

public class SharedBranchExits {

  static int checks;

  static int evaluate(String s) {
    int n;
    if (s == null || (n = s.length()) == 0) {
      checks++;
      n = -1;
    }
    return n;
  }

  static int guarded(int x) {
    if (x >= 0) {
      int value = evaluate(x == 0 ? "" : "abc");
      if (value > 0) return value;
    }
    return -1;
  }

  static void failChoice(int x) {
    switch (x) {
      case 1:
        checks += 2;
        break;
      case 4:
        checks += 3;
        break;
      default:
        assert false : x;
    }
    if (++checks < 0) assert false;
  }

  static int put(int[] values, int key) {
    int i = 0;
    if (values[0] == 0) values[0] = key;
    else {
      if (values[0] != key) {
        for (;;) {
          int value = values[++i];
          if (value == 0) {
            values[i] = key;
            if (i > 1) checks++;
            break;
          }
          if (value == key) break;
        }
      }
      if (values[i] == key && i == 1) return i;
    }
    checks++;
    return -i;
  }

  static IntPredicate smaller(int limit) {
    return value -> {
      boolean matches = value < limit;
      return matches;
    };
  }

  public static void main(String[] args) {
    System.out.println(evaluate(null) + ":" + evaluate("") + ":" + evaluate("ok"));
    for (int i = -1; i <= 1; i++) System.out.println(guarded(i));
    int[] values = { 0, 0, 0 };
    for (int i : new int[] { 1, 2, 1, 2, 3 }) System.out.println(put(values, i) + ":" + checks);
    failChoice(1);
    failChoice(4);
    try {
      failChoice(3);
    } catch (AssertionError e) {
      System.out.println(e.getMessage());
    }
    System.out.println(checks + ":" + smaller(3).test(2) + ":" + smaller(3).test(5));
  }
}
