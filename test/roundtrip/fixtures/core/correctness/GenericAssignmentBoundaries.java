import java.lang.reflect.Array;
import java.util.Arrays;
import java.util.Comparator;
import java.util.Objects;
import java.util.function.Consumer;
import java.util.function.Supplier;

public class GenericAssignmentBoundaries {

  static class Cell<E> {

    E value;

    Cell(E value) {
      this.value = Objects.requireNonNull(value);
    }
  }

  static <E> Cell<E> read(Cell<?>[] cells) {
    Cell<E> first = (Cell<E>) cells[0];
    return first;
  }

  static <T> T[] sorted(Object[] source, T[] template, Comparator<? super T> order) {
    T[] result = (T[]) Array.newInstance(template.getClass().getComponentType(), source.length);
    for (int i = 0; i < result.length; i++) result[i] = (T) source[i];
    Arrays.sort(result, order);
    return result;
  }

  static <T> int visit(Object[] pair, Consumer<? super T> action, Comparator<? super T> order) {
    T first = (T) pair[0];
    action.accept(first);
    action.accept((T) pair[1]);
    return order.compare(first, (T) pair[1]);
  }

  static <E> Class<? extends E> narrow(Class<?> type) {
    return (Class<? extends E>) type;
  }

  static <E> boolean isObjectArray(Class<? extends E[]> type) {
    return type == (Class) Object[].class;
  }

  static <X extends Throwable> void fail(Supplier<? extends X> factory) throws X {
    throw factory.get();
  }

  static <X extends Throwable> void rethrow(Throwable error) throws X {
    throw (X) error;
  }

  public static void main(String[] args) {
    Cell<?>[] cells = { new Cell<String>("one") };
    Cell<String> cell = read(cells);
    System.out.println(cell.value);
    Object[] pair = { "b", "A" };
    Comparator<String> order = String.CASE_INSENSITIVE_ORDER;
    System.out.println(Arrays.toString(sorted(pair, new String[0], order)));
    System.out.println(visit(pair, System.out::println, order));
    System.out.println(narrow(String.class).getName());
    System.out.println(isObjectArray(Object[].class));
    System.out.println(isObjectArray(String[].class));
    try {
      sorted(new Object[] { 42 }, new String[0], order);
    } catch (ArrayStoreException expected) {
      System.out.println("array store");
    }
    try {
      fail(IllegalArgumentException::new);
    } catch (IllegalArgumentException expected) {
      System.out.println("supplier");
    }
    try {
      rethrow(new IllegalStateException());
    } catch (IllegalStateException expected) {
      System.out.println("direct");
    }
  }
}
