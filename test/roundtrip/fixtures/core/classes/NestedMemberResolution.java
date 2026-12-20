import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;
import java.lang.ref.WeakReference;
import java.lang.reflect.AnnotatedParameterizedType;
import java.lang.reflect.Modifier;
import java.util.function.Function;
import java.util.function.Supplier;

public class NestedMemberResolution {

  @Target(ElementType.TYPE_USE)
  @Retention(RetentionPolicy.RUNTIME)
  @interface Mark {}

  final int base;

  NestedMemberResolution(int base) {
    this.base = base;
  }

  class Start {

    final int number;

    Start(int n) {
      number = base + n;
    }
  }

  class Child extends Start {

    Child(int n) {
      super(n);
    }

    class Leaf {

      int read() {
        return base + number;
      }
    }
  }

  static class Qualified extends Start {

    Qualified(NestedMemberResolution owner, int value) {
      owner.super(value);
    }
  }

  static class Parent {

    static class View {}
  }

  private static class View extends Parent {

    final int value;

    View(int value) {
      this.value = value;
    }

    View(NestedMemberResolution.View previous) {
      this(previous.value + 1);
    }

    Supplier<Integer> read() {
      return new Supplier<Integer>() {
        public Integer get() {
          return NestedMemberResolution.View.this.value;
        }
      };
    }
  }

  static class CopyBase implements Cloneable {}

  protected static class Copy extends CopyBase {

    public Copy clone() {
      try {
        return (Copy) super.clone();
      } catch (CloneNotSupportedException e) {
        throw new AssertionError(e);
      }
    }
  }

  static class Ref<T> extends WeakReference<T> {

    Ref(T value) {
      super(value);
    }
  }

  Function<String, String> formatter(final String text) {
    return new Function<String, String>() {
      final int offset;

      {
        int initial;
        if (base > 2) initial = 3;
        else initial = 7;
        offset = initial;
      }

      public String apply(final String value) {
        int length;
        if (value.isEmpty()) length = offset;
        else length = value.length() + offset;
        Supplier<String> join = new Supplier<String>() {
          public String get() {
            return value + text + base;
          }
        };
        return join.get() + length;
      }
    };
  }

  static Function<String, String> identity() {
    return new @Mark Function<String, String>() {
      public String apply(String value) {
        return value;
      }
    };
  }

  public static void main(String[] args) {
    NestedMemberResolution owner = new NestedMemberResolution(4);
    Child child = owner.new Child(5);
    System.out.println(child.new Leaf().read());
    System.out.println(new Qualified(owner, 12).number);
    System.out.println(new View(new View(9)).read().get());
    System.out.println(Modifier.isPrivate(View.class.getModifiers()));
    System.out.println(Modifier.isProtected(Copy.class.getModifiers()));
    Copy copy = new Copy();
    System.out.println(copy != copy.clone());
    System.out.println(new Ref<NestedMemberResolution>(owner).get() == owner);
    Function<String, String> format = owner.formatter("#");
    System.out.println(format.apply("ok"));
    AnnotatedParameterizedType type = (AnnotatedParameterizedType) identity()
      .getClass()
      .getAnnotatedInterfaces()[0];
    System.out.println(type.isAnnotationPresent(Mark.class));
    System.out.println(type.getAnnotatedActualTypeArguments().length);
    System.out.println(new NestedMemberResolution(1).formatter("-").apply(""));
  }
}
