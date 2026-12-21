package com.union.feature.timeline

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.union.core.designsystem.Union
import com.union.core.designsystem.UnionSpacing
import com.union.core.designsystem.UnionType

/** 时间轴页顶部分段：并集 / 只属于我 / 广场。自绘，每段命中高度 ≥44dp。 */
@Composable
fun SpaceTabs(current: Space, onSelect: (Space) -> Unit, modifier: Modifier = Modifier) {
    val c = Union.colors
    val track = RoundedCornerShape(Union.radius.pill)
    Row(
        modifier
            .fillMaxWidth()
            .clip(track)
            .background(c.sunken)
            .padding(UnionSpacing.x3),
    ) {
        Space.entries.forEach { space ->
            val selected = space == current
            Box(
                Modifier
                    .weight(1f)
                    .heightIn(min = 44.dp)
                    .clip(track)
                    .then(if (selected) Modifier.background(c.card, track).border(1.dp, c.line, track) else Modifier)
                    .selectable(selected = selected, role = Role.Tab, onClick = { onSelect(space) }),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    space.label,
                    fontSize = UnionType.body,
                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                    color = if (selected) c.ink else c.ink2,
                )
            }
        }
    }
}
