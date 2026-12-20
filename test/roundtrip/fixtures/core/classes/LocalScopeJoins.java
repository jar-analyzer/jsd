public class LocalScopeJoins {

  static final boolean enabled;

  static {
    int n = Integer.parseInt("2");
    enabled = (n & 1) == 0;
  }

  static int change(int mode) {
    if (mode == 0) {
      String text = Integer.toString(mode);
      System.out.println(text);
    }
    int offset;
    int[] target = new int[3];
    if (mode > 1) {
      offset = 2;
    } else {
      offset = 1;
    }
    target[offset] = mode + 1;
    return target[1] * 10 + target[2];
  }

  static void switches(int mode) {
    switch (mode) {
      case 0: {
        int result = mode + 8;
        System.out.println(result);
        break;
      }
      case 1: {
        long result = mode * 9L;
        System.out.println(result);
        break;
      }
      default: {
        String result = Integer.toString(mode);
        System.out.println(result);
      }
    }
  }

  static <T> T[] choose(T[] left, T[] right, boolean first) {
    T[] result;
    if (first) result = left;
    else result = right;
    return result;
  }

  public static void main(String[] args) {
    System.out.println(enabled);
    for (int m = 0; m < 3; m++) {
      switches(m);
      System.out.println(change(m));
      System.out.println(choose(new String[] { "left" }, new String[] { "right" }, m == 0)[0]);
    }
  }
}
