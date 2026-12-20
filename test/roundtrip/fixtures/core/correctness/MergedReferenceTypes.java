import java.util.ArrayList;
import java.util.LinkedList;
import java.util.List;

public class MergedReferenceTypes {

  static String pick(boolean first) {
    List<String> result = first ? new ArrayList<String>() : new LinkedList<String>();
    result.add("ok");
    Object[] array = first ? new String[] { "x" } : new Integer[] { 7 };
    return result.getClass().getSimpleName() + result.get(0) + array[0];
  }

  public static void main(String[] args) {
    System.out.println(pick(false));
    System.out.println(pick(true));
  }
}
