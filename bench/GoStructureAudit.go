// The structure benchmark builds this standalone helper, never its inputs.
package main

import (
	"encoding/json"
	"go/ast"
	"go/build"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"strconv"
)

type importSite struct {
	Line    int
	Kind    string
	Targets []int
}

type inspectedFile struct {
	Status  string
	Sites   []importSite
	Symbols []symbol
}

type symbol struct {
	Name       string
	Start, End int
}

func resolve(ctx *build.Context, name, dir string, inputs map[string]int, source int) (string, []int) {
	pkg, err := ctx.Import(name, dir, build.IgnoreVendor)
	if err != nil {
		return "unresolved", nil
	}
	if pkg.Goroot {
		return "standard_library", nil
	}
	var targets []int
	for _, filename := range pkg.GoFiles {
		if id, found := inputs[filepath.Join(pkg.Dir, filename)]; found && id != source {
			targets = append(targets, id)
		}
	}
	if len(targets) == 0 {
		return "unresolved", nil
	}
	return "local", targets
}

func main() {
	// The input maps absolute paths in a scratch GOPATH to pinned file IDs.
	var inputs map[string]int
	if err := json.NewDecoder(os.Stdin).Decode(&inputs); err != nil {
		panic(err)
	}
	ctx := build.Default
	ctx.GOPATH = os.Args[1]
	ctx.GOOS, ctx.GOARCH, ctx.CgoEnabled = "linux", "amd64", false
	ctx.ToolTags = []string{"amd64.v1"}
	result := make(map[int]inspectedFile)
	for path, id := range inputs {
		positions := token.NewFileSet()
		file, err := parser.ParseFile(positions, path, nil, parser.SkipObjectResolution)
		if err != nil {
			result[id] = inspectedFile{Status: "syntax_error"}
			continue
		}
		dir := filepath.Dir(path)
		active, err := ctx.MatchFile(dir, filepath.Base(path))
		if err != nil {
			panic(err)
		}
		row := inspectedFile{Status: "active"}
		ast.Inspect(file, func(node ast.Node) bool {
			var name string
			switch decl := node.(type) {
			case *ast.FuncDecl:
				name = decl.Name.Name
			case *ast.TypeSpec:
				name = decl.Name.Name
			default:
				return true
			}
			row.Symbols = append(row.Symbols, symbol{
				Name:  name,
				Start: positions.PositionFor(node.Pos(), false).Line,
				End:   positions.PositionFor(node.End()-1, false).Line,
			})
			return true
		})
		for _, spec := range file.Imports {
			name, err := strconv.Unquote(spec.Path.Value)
			if err != nil {
				panic(err)
			}
			if name == "C" {
				active = false
			}
			line := positions.PositionFor(spec.Pos(), false).Line
			kind, targets := resolve(&ctx, name, dir, inputs, id)
			row.Sites = append(row.Sites, importSite{Line: line, Kind: kind, Targets: targets})
		}
		if !active {
			row.Status = "build_excluded"
		}
		result[id] = row
	}
	if err := json.NewEncoder(os.Stdout).Encode(result); err != nil {
		panic(err)
	}
}
