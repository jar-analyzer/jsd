import java.io.IOException;

public class ResourceContinuation implements AutoCloseable {

  static int state;

  static ResourceContinuation open() {
    state++;
    return new ResourceContinuation();
  }

  public void close() throws IOException {
    state *= 2;
  }

  static void load(boolean enabled, boolean fail) {
    try (ResourceContinuation first = open()) {
      if (first == null) throw new IllegalStateException();
      state += 3;
    } catch (IOException ex) {
      throw new IllegalStateException(ex);
    }
    if (enabled) state += 5;
    try {
      if (enabled) {
        state += 7;
        try (ResourceContinuation second = new ResourceContinuation()) {
          if (fail) throw new IOException();
          state += 11;
        }
        state += 13;
      }
    } catch (IOException ex) {
      state += 17;
    }
    System.out.println(state);
  }

  public static void main(String[] args) {
    load(false, false);
    load(true, false);
    load(true, true);
  }
}
