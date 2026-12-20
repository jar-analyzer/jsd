public class LoopReturns {

  public static void main(String[] args) {
    LoopReturns l = new LoopReturns();
    System.out.println(l.findFirst(new int[] { 5, 3, 8, 8, 2 }, 8));
    System.out.println(l.findFirst(new int[] { 1, 2, 3 }, 9));
    System.out.println(l.scan(null));
    System.out.println(l.scan("alpha"));
    System.out.println(l.scan("beta gamma"));
    System.out.println(l.nestedLoops(2, 3));
    System.out.println(l.withContinue(6));
    System.out.println(l.accumulate(new int[] { 0, 2, 0, 5, -1, 9 }));
    for (int target : new int[] { 2, 4, 6, 1, 7 }) {
      System.out.println(l.search(new int[] { 4, 2, 6 }, target, false));
      System.out.println(l.search(new int[] { 4, 6, 2 }, target, true));
    }
    System.out.println(l.misses);
    System.out.println(l.checks);
    System.out.println(l.stride(-2));
    System.out.println(l.stride(4));
    System.out.println(l.stride(9));
  }

  int misses;
  int checks;

  boolean hasChild(int i, int size) {
    checks++;
    return i < size;
  }

  int search(int[] keys, int target, boolean reversed) {
    int i = 0;
    int cmp;
    if (reversed) {
      do {
        cmp = keys[i] - target;
        if (cmp < 0) i = 2 * i + 1;
        else if (cmp > 0) i = 2 * i + 2;
        else return i;
      } while (hasChild(i, keys.length));
    } else {
      do {
        cmp = target - keys[i];
        if (cmp < 0) i = 2 * i + 1;
        else if (cmp > 0) i = 2 * i + 2;
        else return i;
      } while (hasChild(i, keys.length));
    }
    misses++;
    return cmp < 0 ? -i : i;
  }

  int stride(int remaining) {
    int distance = 0;
    do {
      if (remaining < 0) remaining += 2;
      else if (remaining > 0) remaining -= 2;
      else return distance;
    } while ((distance += 2) < 6);
    return -distance;
  }

  int accumulate(int[] data) {
    int i = 0;
    int total = 0;
    while (i < data.length) {
      int value = data[i++];
      int delta;
      if (value == 0) {
        delta = i;
      } else {
        delta = value;
        if (delta < 0) break;
        delta += 2;
      }
      if (delta != 0) total += delta;
    }
    return total;
  }

  int findFirst(int[] data, int target) {
    for (int i = 0; i < data.length; i++) {
      if (data[i] == target) {
        return i;
      }
    }
    return -1;
  }

  String scan(String s) {
    if (s == null) return "none";
    for (int i = 0; i < s.length(); i++) {
      char ch = s.charAt(i);
      if (ch == 'a') continue;
      if (ch == ' ') return "space@" + i;
      if (i > 10) return "long";
    }
    return "clean:" + s;
  }

  int nestedLoops(int rows, int cols) {
    int total = 0;
    outer: for (int i = 0; i < rows; i++) {
      for (int j = 0; j < cols; j++) {
        if (j == 2 && i == 1) {
          total += 100;
          continue outer;
        }
        if (i + j > 4) {
          break outer;
        }
        total += 1;
      }
      total += 10;
    }
    return total;
  }

  int withContinue(int n) {
    int sum = 0;
    for (int i = 0; i < n; i++) {
      if (i % 2 != 0) continue;
      if (i == 4) break;
      sum += i;
    }
    return sum;
  }
}
