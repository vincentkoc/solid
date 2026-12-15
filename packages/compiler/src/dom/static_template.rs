use crate::error::{Error, Result};
use oxc_ast::ast::{BinaryOperator, Expression, JSXChild, JSXElement, JSXExpression};

use crate::dom::attrs::CloseTagContext;
use crate::dom::element::{
    AstDomTransform, children_attribute_child, jsx_expression_to_expression,
};
use crate::shared::utils::{
    element_name, escape_html_text, escape_html_text_expression, is_component_name,
    static_jsx_expression_value, trim_jsx_text,
};

pub(crate) fn static_raw_text<'a>(
    ctx: &AstDomTransform<'a, '_>,
    element: &JSXElement<'a>,
    tag: &str,
    children: &[JSXChild<'a>],
) -> Option<String> {
    if !matches!(tag, "script" | "style") || ctx.foreign_raw_text_spans.contains(&element.span) {
        return None;
    }
    let mut text = String::new();
    let mut needs_raw_text = false;
    for child in children {
        match child {
            JSXChild::Text(node) => text.push_str(&trim_jsx_text(&node.value)),
            JSXChild::ExpressionContainer(container) => {
                if matches!(container.expression, JSXExpression::EmptyExpression(_)) {
                    continue;
                }
                let value = ctx.static_jsx_expression_value(&container.expression)?;
                needs_raw_text |= value.contains('&') || needs_text_insertion(&value);
                text.push_str(&value);
            }
            _ => return None,
        }
    }
    needs_raw_text.then_some(text)
}

pub(crate) fn needs_text_insertion(text: &str) -> bool {
    text.contains(['<', '\r', '\0', '\u{fffd}'])
}

pub(crate) fn raw_text_value<'a>(
    ctx: &AstDomTransform<'a, '_>,
    element: &JSXElement<'a>,
    text: &str,
) -> Expression<'a> {
    let literal = |value: &str| {
        ctx.ast()
            .expression_string_literal(element.span, ctx.allocator.alloc_str(value), None)
    };
    if !text.contains('\u{fffd}') {
        return literal(text);
    }

    // Oxc uses U+FFFD as a sentinel for lone UTF-16 surrogates. Each original
    // literal carries its own decoding flag, which a folded Rust string loses.
    let mut value = literal("");
    for child in &element.children {
        let piece = match child {
            JSXChild::Text(node) => literal(&trim_jsx_text(&node.value)),
            JSXChild::ExpressionContainer(container)
                if !matches!(container.expression, JSXExpression::EmptyExpression(_)) =>
            {
                jsx_expression_to_expression(&container.expression, ctx.allocator)
            }
            _ => continue,
        };
        value = ctx
            .ast()
            .expression_binary(element.span, value, BinaryOperator::Addition, piece);
    }
    value
}

pub(crate) fn lower_static_native_template<'a>(
    ctx: &AstDomTransform<'a, '_>,
    element: &JSXElement<'a>,
    close_context: CloseTagContext,
) -> Result<Option<crate::dom::template::TemplateHtml>> {
    if is_component_name(&element.opening_element.name) {
        return Ok(None);
    }

    let tag_name = element_name(&element.opening_element.name)?;

    // Claim targets (a[href] / form[action]) can't inline into a static
    // subtree — the emitted claimElement call needs an element reference, so
    // they take the dynamic-child path. Descendants are covered by recursion
    // (a child returning None propagates None up).
    if crate::dom::element::is_claim_target(&tag_name, &element.opening_element.attributes) {
        return Ok(None);
    }
    // Owner context is a runtime assignment. Custom elements, customized
    // built-ins, and slots therefore cannot disappear into a static nested
    // template even when their attributes and children are otherwise static.
    if ctx.should_capture_custom_element_context(element, &tag_name) {
        return Ok(None);
    }

    let mut template = crate::dom::template::TemplateHtml::open_tag(&tag_name);

    // Attributes only land in the emitted markup, not the validation variant.
    let Some(children_replacement) = ctx.try_append_planned_static_attributes(
        &element.opening_element.attributes,
        &tag_name,
        &mut template.html,
    )?
    else {
        return Ok(None);
    };

    template.push_both(">");

    if tag_name == "noscript" {
        if ctx.should_close_tag(&tag_name, close_context.clone()) {
            template.html.push_str(&format!("</{tag_name}>"));
        }
        if !crate::shared::utils::is_void_element(&tag_name) {
            template.closed.push_str(&format!("</{tag_name}>"));
        }
        return Ok(Some(template));
    }

    let child_to_be_closed = ctx.child_close_context(&tag_name, close_context.clone());
    // The textarea `value` fold replaces the element's children with a
    // single synthesized child.
    let attribute_child = if children_replacement.is_none()
        && element.children.is_empty()
        && !crate::shared::utils::is_void_element(&tag_name)
    {
        children_attribute_child(ctx, element)
    } else {
        None
    };
    let children: &[JSXChild<'a>] = match (&children_replacement, &attribute_child) {
        (Some(child), _) | (_, Some(child)) => std::slice::from_ref(child),
        (None, None) => &element.children,
    };
    let raw_text = static_raw_text(ctx, element, &tag_name, children);
    if raw_text.as_deref().is_some_and(needs_text_insertion) {
        return Ok(None);
    }
    let children = if let Some(text) = raw_text {
        template.push_both(&text);
        &[][..]
    } else {
        children
    };
    let last_element = ctx.find_last_element(children);
    let dropped = ctx.leading_line_break_end(&tag_name, children);
    if dropped > 0 {
        template.push_both("\n");
    }
    for (index, child) in children.iter().enumerate().skip(dropped) {
        match child {
            JSXChild::Text(text) => {
                let text = trim_jsx_text(&text.value);
                if !text.is_empty() {
                    template.push_both(&escape_html_text(&text));
                }
            }
            JSXChild::ExpressionContainer(container) => {
                if matches!(container.expression, JSXExpression::EmptyExpression(_)) {
                    continue;
                }
                let value = ctx
                    .static_jsx_expression_value(&container.expression)
                    .or_else(|| static_jsx_expression_value(&container.expression));
                let Some(value) = value else {
                    return Ok(None);
                };
                template.push_both(&escape_html_text_expression(&value));
            }
            JSXChild::Element(child) => {
                // Cross-renderer nesting errors even in fully static subtrees
                // (Babel routes the child through the other renderer's
                // transform first, then throws in `transformChildren`).
                if ctx.is_foreign_element(child) {
                    let child_tag = element_name(&child.opening_element.name)?;
                    return Err(Error::from_reason(format!(
                        "<{child_tag}> is not supported in <{tag_name}>.\n      Wrap the usage with a component that would render this element, eg. Canvas"
                    )));
                }
                let Some(child_template) = lower_static_native_template(
                    ctx,
                    child,
                    CloseTagContext {
                        last_element: Some(index) == last_element,
                        to_be_closed: child_to_be_closed.clone(),
                    },
                )?
                else {
                    return Ok(None);
                };
                template.append(child_template);
            }
            _ => return Ok(None),
        }
    }

    if ctx.should_close_tag(&tag_name, close_context) {
        template.html.push_str(&format!("</{tag_name}>"));
    }
    if !crate::shared::utils::is_void_element(&tag_name) {
        template.closed.push_str(&format!("</{tag_name}>"));
    }

    Ok(Some(template))
}
