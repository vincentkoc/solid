use crate::shared::utils::is_component_name;
use oxc_ast::ast::{
    JSXAttributeItem, JSXAttributeName, JSXAttributeValue, JSXElement, JSXExpression, JSXFragment,
    JSXOpeningElement, Program,
};
use oxc_ast_visit::{Visit, walk};

fn frame_key(item: &JSXAttributeItem<'_>) -> bool {
    matches!(item, JSXAttributeItem::Attribute(attr)
        if matches!(&attr.name, JSXAttributeName::Identifier(name)
            if matches!(name.name.as_str(), "$key" | "_key"))
        && !matches!(&attr.value, Some(JSXAttributeValue::ExpressionContainer(value))
            if matches!(value.expression, JSXExpression::EmptyExpression(_))))
}

#[derive(Clone, Copy)]
pub(crate) struct FrameTail {
    pub(crate) first: usize,
    pub(crate) last: usize,
}

impl FrameTail {
    pub(crate) fn for_opening(opening: &JSXOpeningElement<'_>) -> Option<Self> {
        let attrs = &opening.attributes;
        if attrs.len() < 3 || is_component_name(&opening.name) {
            return None;
        }
        let spread = attrs
            .iter()
            .rposition(|a| matches!(a, JSXAttributeItem::SpreadAttribute(_)))?;
        let mut keys = attrs
            .iter()
            .enumerate()
            .skip(spread + 1)
            .filter(|(_, a)| frame_key(a));
        let first = keys.next()?.0;
        let last = keys.next_back()?.0;
        // JSX property initializers can run eagerly when the props object is constructed.
        if attrs[first..=last].iter().any(|item| frame_key(item) && matches!(item,
            JSXAttributeItem::Attribute(a) if matches!(&a.value,
                Some(JSXAttributeValue::Element(_) | JSXAttributeValue::Fragment(_)) ) ||
                matches!(&a.value, Some(JSXAttributeValue::ExpressionContainer(v))
                if matches!(v.expression, JSXExpression::JSXElement(_) | JSXExpression::JSXFragment(_))))) {
            return None;
        }
        Some(Self { first, last })
    }

    pub(crate) fn shadowed(self, i: usize, item: &JSXAttributeItem<'_>) -> bool {
        (self.first..self.last).contains(&i) && frame_key(item)
    }
}

#[derive(Default)]
struct ContainsJsx {
    found: bool,
}
impl<'a> Visit<'a> for ContainsJsx {
    fn visit_jsx_element(&mut self, _: &JSXElement<'a>) {
        self.found = true;
    }
    fn visit_jsx_fragment(&mut self, _: &JSXFragment<'a>) {
        self.found = true;
    }
}

pub(crate) fn needs_original_validation(program: &Program<'_>) -> bool {
    struct Scan {
        shadowed: ContainsJsx,
    }
    impl<'a> Visit<'a> for Scan {
        fn visit_jsx_opening_element(&mut self, opening: &JSXOpeningElement<'a>) {
            if self.shadowed.found {
                return;
            }
            if let Some(keys) = FrameTail::for_opening(opening) {
                for i in keys.first..keys.last {
                    let item = &opening.attributes[i];
                    if frame_key(item) {
                        self.shadowed.visit_jsx_attribute_item(item);
                    }
                }
            }
            walk::walk_jsx_opening_element(self, opening);
        }
    }
    let mut scan = Scan {
        shadowed: ContainsJsx::default(),
    };
    scan.visit_program(program);
    scan.shadowed.found
}
