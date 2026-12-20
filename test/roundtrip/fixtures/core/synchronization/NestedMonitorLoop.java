public class NestedMonitorLoop {

  final Object outer = new Object();
  final Object inner = new Object();
  int index;
  int trace;

  int next() throws InterruptedException {
    index++;
    if (index == 2) throw new InterruptedException();
    return index;
  }

  void checkLocks(boolean a, boolean b) {
    if (Thread.holdsLock(outer) != a) throw new AssertionError();
    if (Thread.holdsLock(inner) != b) throw new AssertionError();
  }

  void drain() {
    for (;;) {
      try {
        boolean ready;
        synchronized (outer) {
          if (index >= 5) break;
          int item = next();
          synchronized (inner) {
            checkLocks(true, true);
            if (item == 3) {
              trace += 10;
              continue;
            }
            if ((ready = item >= 4)) trace += item;
          }
          checkLocks(true, false);
          if (!ready) trace += 100;
        }
        checkLocks(false, false);
        if (ready) trace *= 2;
      } catch (InterruptedException ex) {
        checkLocks(false, false);
      }
    }
  }

  public static void main(String[] args) {
    NestedMonitorLoop test = new NestedMonitorLoop();
    test.drain();
    test.checkLocks(false, false);
    System.out.println(test.index);
    System.out.println(test.trace);
  }
}
