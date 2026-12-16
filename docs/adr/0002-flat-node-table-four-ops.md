# 0002. One flat node table and four ops for design and motion

Date: 2026-12-16. Status: proposed.

## Context
One document must hold static design and motion, be edited by people and agents through one path, support undo and
later multiplayer, and stay readable in git.

## Decision
The document is a flat table of nodes. Tree structure is `parent` plus a fractional `order` on each node. Components,
instances, variables, scenes, blocks, devices and cameras are node kinds. All edits are `create`, `set`, `move` or
`delete`, grouped in atomic transactions. Instance overrides are properties on the instance keyed by the target's
path. One property table per kind is the source for types, validation, the file schema and agent tool schemas.

## Why
- Validation, inversion and convergence are written once, not once per feature.
- Agents learn four ops; new features add kinds and properties, not tools.
- Three independent design sketches converged on this shape.

## Consequences
- Ops are loosely typed at the boundary; safety comes from runtime validation.
- List-valued properties (fills) are one cell: concurrent edits to different entries lose one.
- A long timeline is many small nodes.
- Overrides and blocks can be orphaned when their target is deleted; they are ignored and reported by lint.

## Rejected
Nested tree with child arrays; a separate timeline structure with its own ops; rich domain ops (addFill, addKeyframe);
overrides as separate entities.
