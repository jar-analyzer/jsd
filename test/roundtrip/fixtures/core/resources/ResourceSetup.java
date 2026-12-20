import java.io.IOException;

public class ResourceSetup implements AutoCloseable {

  final String label;

  ResourceSetup(String label) {
    this.label = label;
    System.out.println(label);
  }

  static ResourceSetup open(String name) throws IOException {
    return new ResourceSetup(name);
  }

  public void close() throws IOException {
    System.out.println("close " + label);
    if (label.equals("inner")) throw new IOException("closing");
  }

  static void run(boolean fail) {
    try {
      String name = "outer";
      System.out.println("setup");
      try (ResourceSetup a = open(name); ResourceSetup b = new ResourceSetup("inner")) {
        if (fail) throw new IOException("body");
        System.out.println(a.label + b.label);
      }
    } catch (IOException ex) {
      System.out.println(ex.getMessage());
      System.out.println(ex.getSuppressed().length);
    }
  }

  public static void main(String[] args) {
    run(false);
    run(true);
  }
}
