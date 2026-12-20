import java.net.URI;
import java.nio.file.FileSystems;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Set;

class RuntimeClasses {

  public static void main(String[] names) throws Exception {
    var selected = Set.of(names);
    var runtime = FileSystems.getFileSystem(URI.create("jrt:/"));
    var source = runtime.getPath("/modules/java.base/java/util");
    try (var entries = Files.newDirectoryStream(source, "*.class")) {
      for (var entry : entries) {
        var name = entry.getFileName().toString();
        var root = name.substring(0, name.length() - 6).split("\\$", 2)[0];
        if (selected.contains(root)) Files.copy(entry, Path.of(name));
      }
    }
  }
}
