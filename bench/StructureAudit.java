import com.sun.source.tree.*;
import com.sun.source.util.*;
import java.nio.file.Path;
import java.util.*;
import javax.lang.model.element.Element;
import javax.tools.*;

/** Parse and attribute Java inputs with the JDK. No class output or annotation processing. */
class StructureAudit {
    static String path(CompilationUnitTree unit) {
        return Path.of("").toAbsolutePath().relativize(Path.of(unit.getSourceFile().toUri())).toString();
    }

    public static void main(String[] args) throws Exception {
        JavaCompiler compiler = ToolProvider.getSystemJavaCompiler();
        DiagnosticCollector<JavaFileObject> diagnostics = new DiagnosticCollector<>();
        try (var files = compiler.getStandardFileManager(diagnostics, null, null)) {
            files.setLocation(StandardLocation.CLASS_PATH, List.of());
            files.setLocation(StandardLocation.SOURCE_PATH, List.of());
            var task = (JavacTask) compiler.getTask(null, files, diagnostics,
                List.of("-proc:none"), null, files.getJavaFileObjectsFromStrings(List.of(args)));
            var trees = Trees.instance(task);
            var positions = trees.getSourcePositions();
            var units = new ArrayList<CompilationUnitTree>();
            for (var unit : task.parse()) {
                units.add(unit);
                // Read syntax before attribution inserts implicit constructors.
                new TreePathScanner<Void, Void>() {
                    void symbol(Tree node, String name) {
                        if (name.isEmpty()) return;
                        long start = positions.getStartPosition(unit, node);
                        long end = positions.getEndPosition(unit, node);
                        if (start < 0 || end <= start) return;
                        System.out.printf("symbol\t%s\t%s\t%d\t%d%n", path(unit), name,
                            unit.getLineMap().getLineNumber(start), unit.getLineMap().getLineNumber(end - 1));
                    }
                    public Void visitClass(ClassTree node, Void unused) {
                        symbol(node, node.getSimpleName().toString());
                        return super.visitClass(node, unused);
                    }
                    public Void visitMethod(MethodTree node, Void unused) {
                        String name = node.getName().toString();
                        if (name.equals("<init>")) name = ((ClassTree) getCurrentPath().getParentPath().getLeaf()).getSimpleName().toString();
                        symbol(node, name);
                        return super.visitMethod(node, unused);
                    }
                }.scan(unit, null);
            }
            for (var diagnostic : diagnostics.getDiagnostics()) {
                if (diagnostic.getKind() == Diagnostic.Kind.ERROR && diagnostic.getSource() != null)
                    System.out.println("invalid\t" + Path.of("").toAbsolutePath().relativize(Path.of(diagnostic.getSource().toUri())));
            }
            task.analyze();
            for (var unit : units) {
                for (var site : unit.getImports()) {
                    long offset = positions.getStartPosition(unit, site);
                    if (offset < 0) continue;
                    long line = unit.getLineMap().getLineNumber(offset);
                    System.out.printf("site\t%s\t%d%n", path(unit), line);
                    if (!(site.getQualifiedIdentifier() instanceof MemberSelectTree member)) continue;
                    if (!site.isStatic() && member.getIdentifier().contentEquals("*")) {
                        for (var candidate : units) {
                            if (candidate != unit && member.getExpression().toString().equals(String.valueOf(candidate.getPackageName())))
                                System.out.printf("edge\t%s\t%d\t%s%n", path(unit), line, path(candidate));
                        }
                    } else {
                        Tree owner = site.isStatic() ? member.getExpression() : member;
                        Element element = trees.getElement(TreePath.getPath(unit, owner));
                        TreePath declaration = element == null ? null : trees.getPath(element);
                        if (declaration != null && declaration.getCompilationUnit() != unit)
                            System.out.printf("edge\t%s\t%d\t%s%n", path(unit), line, path(declaration.getCompilationUnit()));
                    }
                }
            }
        }
    }
}
