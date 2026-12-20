public class BooleanAcrossCatch {

  static boolean addAll(int[] values) {
    try {
      boolean modified = false;
      for (int value : values) {
        if (value < 0) throw new IllegalArgumentException();
        modified = true;
      }
      return modified;
    } catch (IllegalArgumentException error) {
      throw new IndexOutOfBoundsException();
    }
  }

  public static void main(String[] args) {
    System.out.println(addAll(new int[0]));
    System.out.println(addAll(new int[] { 1, 2 }));
    try {
      addAll(new int[] { 1, -1 });
    } catch (IndexOutOfBoundsException error) {
      System.out.println("caught");
    }
  }
}
