import { useState } from "react";
import {
    Pressable,
    StyleSheet,
    Text,
    TextInput,
    View,
    useColorScheme,
    type KeyboardTypeOptions,
} from "react-native";

type AppTextInputProps = {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  error?: string;
  secureTextEntry?: boolean;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: "none" | "sentences" | "words" | "characters";
  editable?: boolean;
};

export function AppTextInput({
  label,
  value,
  onChangeText,
  placeholder,
  error,
  secureTextEntry = false,
  keyboardType = "default",
  autoCapitalize = "sentences",
  editable = true,
}: AppTextInputProps) {
  const colorScheme = useColorScheme();
  const [passwordVisible, setPasswordVisible] = useState(false);
  const isDark = colorScheme === "dark";

  return (
    <View style={styles.container}>
      <Text style={[styles.label, { color: isDark ? "#FFFFFF" : "#171717" }]}>
        {label}
      </Text>

      <View
        style={[
          styles.inputContainer,
          {
            backgroundColor: isDark ? "#222222" : "#FFFFFF",
            borderColor: error ? "#DC2626" : isDark ? "#555555" : "#D4D4D4",
          },
        ]}
      >
        <TextInput
          accessibilityLabel={label}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={isDark ? "#999999" : "#777777"}
          secureTextEntry={secureTextEntry && !passwordVisible}
          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize}
          editable={editable}
          style={[styles.input, { color: isDark ? "#FFFFFF" : "#171717" }]}
        />

        {secureTextEntry ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              passwordVisible ? "Hide password" : "Show password"
            }
            onPress={() => setPasswordVisible((visible) => !visible)}
            style={styles.visibilityButton}
          >
            <Text
              style={[
                styles.visibilityText,
                { color: isDark ? "#FFFFFF" : "#171717" },
              ]}
            >
              {passwordVisible ? "Hide" : "Show"}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: "100%",
    gap: 8,
  },
  label: {
    fontSize: 14,
    fontWeight: "600",
  },
  inputContainer: {
    minHeight: 52,
    borderWidth: 1,
    borderRadius: 14,
    paddingLeft: 16,
    paddingRight: 12,
    flexDirection: "row",
    alignItems: "center",
  },
  input: {
    flex: 1,
    minHeight: 50,
    paddingVertical: 10,
    fontSize: 16,
  },
  visibilityButton: {
    paddingVertical: 10,
    paddingLeft: 12,
  },
  visibilityText: {
    fontSize: 13,
    fontWeight: "600",
  },
  error: {
    color: "#DC2626",
    fontSize: 12,
  },
});
