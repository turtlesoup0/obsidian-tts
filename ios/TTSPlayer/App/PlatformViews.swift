// PlatformViews.swift — iOS/iPadOS 전용 수정자를 macOS 에서도 컴파일되게 감싼 것

import SwiftUI

extension View {
    @ViewBuilder func inlineTitle() -> some View {
        #if os(iOS)
        navigationBarTitleDisplayMode(.inline)
        #else
        self
        #endif
    }

    @ViewBuilder func urlField() -> some View {
        #if os(iOS)
        keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
        #else
        autocorrectionDisabled()
        #endif
    }

    /// macOS 시트는 내용 크기로 줄어들므로 크기와 폼 모양을 지정한다
    @ViewBuilder func sheetForm() -> some View {
        #if os(macOS)
        formStyle(.grouped).frame(width: 460, height: 420)
        #else
        self
        #endif
    }
}
