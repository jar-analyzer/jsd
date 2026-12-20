import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedList;
import java.util.List;
import java.util.ListIterator;
import java.util.RandomAccess;

public class BranchLoopInitializers {

  final boolean[] flags = new boolean[4];
  boolean all = true;

  void mark(int mask) {
    if (mask == 15) {
      for (int i = 0; i < flags.length; i++) flags[i] = true;
      all = true;
    } else {
      for (int i = 0; i < flags.length; i++) {
        if ((mask & 1) == 1) flags[i] = true;
        else if (all && !flags[i]) all = false;
        mask >>>= 1;
      }
    }
  }

  static boolean replace(List<String> list, String old, String value) {
    boolean changed = false;
    int size = list.size();
    if (list instanceof RandomAccess) {
      if (old == null) {
        for (int i = 0; i < size; i++) {
          if (list.get(i) == null) {
            list.set(i, value);
            changed = true;
          }
        }
      } else {
        for (int i = 0; i < size; i++) {
          if (old.equals(list.get(i))) {
            list.set(i, value);
            changed = true;
          }
        }
      }
    } else {
      ListIterator<String> it = list.listIterator();
      if (old == null) {
        for (int i = 0; i < size; i++) {
          if (it.next() == null) {
            it.set(value);
            changed = true;
          }
        }
      } else {
        for (int i = 0; i < size; i++) {
          if (old.equals(it.next())) {
            it.set(value);
            changed = true;
          }
        }
      }
    }
    return changed;
  }

  static void check(List<String> values) {
    values.add("a");
    values.add(null);
    values.add("a");
    System.out.println(replace(values, "a", "b"));
    System.out.println(replace(values, null, "c"));
    System.out.println(replace(values, "a", "d"));
    System.out.println(values);
  }

  public static void main(String[] args) {
    BranchLoopInitializers test = new BranchLoopInitializers();
    test.mark(5);
    System.out.println(Arrays.toString(test.flags));
    System.out.println(test.all);
    test.mark(15);
    System.out.println(Arrays.toString(test.flags));
    System.out.println(test.all);
    check(new ArrayList<String>());
    check(new LinkedList<String>());
  }
}
