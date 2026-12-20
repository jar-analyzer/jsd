import java.io.IOException;
import java.util.AbstractCollection;
import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.Comparator;
import java.util.Iterator;
import java.util.OptionalDouble;
import java.util.OptionalInt;
import java.util.OptionalLong;
import java.util.Random;
import java.util.function.Supplier;

class RuntimeChecks {

  public static void main(String[] args) throws Exception {
    String name = args[0];
    Class<?> target = Class.forName("java.util." + name, false, null);
    String source = target.getResource(name + ".class").getProtocol();
    if (!source.equals(args[1])) throw new AssertionError(name + " loaded from " + source);
    switch (name) {
      case "OptionalInt" -> optional(
        OptionalInt.of(-41)::orElseThrow,
        OptionalInt.empty()::orElseThrow
      );
      case "OptionalLong" -> optional(
        OptionalLong.of(4294967297L)::orElseThrow,
        OptionalLong.empty()::orElseThrow
      );
      case "OptionalDouble" -> optional(
        OptionalDouble.of(-0.0)::orElseThrow,
        OptionalDouble.empty()::orElseThrow
      );
      case "AbstractCollection" -> collection();
      case "ArrayDeque" -> deque();
      case "ArrayPrefixHelpers" -> prefix();
      case "TimSort", "ComparableTimSort", "ArraysParallelSortHelpers" -> sort(name);
      default -> throw new IllegalArgumentException(name);
    }
  }

  interface Read {
    Number value(Supplier<IOException> failure) throws IOException;
  }

  static void optional(Read present, Read empty) throws IOException {
    IOException failure = new IOException("empty value");
    int[] calls = { 0 };
    Supplier<IOException> supplier = () -> {
      calls[0]++;
      return failure;
    };
    System.out.println(present.value(supplier));
    if (calls[0] != 0) throw new AssertionError("eager exception supplier");
    try {
      empty.value(supplier);
      throw new AssertionError("missing exception");
    } catch (IOException ex) {
      if (ex != failure || calls[0] != 1) throw new AssertionError("unexpected exception supplier");
      System.out.println(ex.getMessage());
    }
  }

  static void collection() {
    var values = new AbstractCollection<Object>() {
      public int size() {
        return 4;
      }

      public Iterator<Object> iterator() {
        return Arrays.<Object>asList("first", this, null, 4).iterator();
      }
    };
    System.out.println(values);
    System.out.println(values.contains(null));
    System.out.println(values.toArray().length);
  }

  static void deque() {
    var queue = new ArrayDeque<Integer>(8);
    for (int i = 0; i < 8; i++) queue.addLast(i);
    for (int i = 0; i < 5; i++) queue.removeFirst();
    for (int i = 8; i < 13; i++) queue.addLast(i);
    var original = queue.clone();
    queue.forEach(System.out::println);
    queue.removeIf(n -> n % 3 == 0);
    queue.addFirst(-1);
    queue.descendingIterator().forEachRemaining(System.out::println);
    System.out.println(Arrays.toString(original.toArray(new Integer[0])));
  }

  static void prefix() {
    int[] counts = new int[300];
    Integer[] totals = new Integer[counts.length];
    long[] offsets = new long[counts.length];
    double[] weights = new double[counts.length];
    Arrays.setAll(counts, i -> i % 7);
    Arrays.setAll(totals, i -> i % 11);
    Arrays.setAll(offsets, i -> 1L << (i % 40));
    Arrays.setAll(weights, i -> (i % 5) - 2.5);
    Arrays.parallelPrefix(counts, Integer::sum);
    Arrays.parallelPrefix(totals, Integer::sum);
    Arrays.parallelPrefix(offsets, 4, offsets.length - 4, Long::sum);
    Arrays.parallelPrefix(weights, Double::sum);
    System.out.println(Arrays.toString(counts));
    System.out.println(Arrays.toString(totals));
    System.out.println(Arrays.toString(offsets));
    System.out.println(Arrays.toString(weights));
  }

  record Item(int key, int index) implements Comparable<Item> {
    public int compareTo(Item other) {
      return Integer.compare(key, other.key);
    }
  }

  static void sort(String name) {
    Random random = new Random(27182L);
    for (int size : new int[] { 5, 64, 500, 1000, 32768 }) {
      Item[] input = new Item[size];
      Arrays.setAll(input, i -> new Item(random.nextInt(100), i));
      Item[] sorted = input.clone();
      Comparator<Item> order = Comparator.reverseOrder();
      switch (name) {
        case "TimSort" -> Arrays.sort(sorted, order);
        case "ComparableTimSort" -> {
          order = Comparator.naturalOrder();
          Arrays.sort(sorted);
        }
        case "ArraysParallelSortHelpers" -> Arrays.parallelSort(sorted, order);
        default -> throw new IllegalArgumentException(name);
      }
      int[] positions = new int[size];
      for (int i = 0; i < size; i++) {
        Item item = sorted[i];
        if (input[item.index] != item) throw new AssertionError("lost item");
        input[item.index] = null;
        if (i > 0 && order.compare(sorted[i - 1], item) > 0) throw new AssertionError(
          "unsorted at size " + size
        );
        positions[i] = item.index;
      }
      System.out.println(Arrays.toString(positions));
    }
  }
}
